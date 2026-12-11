const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {randomBytes, randomUUID} = require('node:crypto');
const root = process.cwd();
const {chromium, expect} = require(path.join(root,'tests/e2e/node_modules/@playwright/test'));
const base = 'http://127.0.0.1:7091';
const stateName = process.env.VINHGPT_QA_STATE ?? 'pilot-hardening';
const runNamePattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
assert.match(stateName, runNamePattern, 'QA state must be a directory name under temp');
const state = path.join(root,'temp',stateName);
const evidence = path.join(root,'reports','pilot-hardening','evidence');
const screenshots = path.join(root,'reports','pilot-hardening','screenshots');
for (const directory of [state, evidence, screenshots]) fs.mkdirSync(directory, {recursive: true});
const secrets = path.join(state,'qa-credentials.json');
const accounts = fs.existsSync(secrets) ? JSON.parse(fs.readFileSync(secrets)) : {};
const roleSuffix = {student:'student',staff:'staff',admin:'admin','staff-peer':'staff'};
const trim = value => String(value??'').replace(/[\r\n\t]+/g,' ').slice(0,240);
const fold=s=>String(s??'').normalize('NFD').toLowerCase().replace(/\p{M}/gu,'').replace(/đ/g,'d').replace(/\s+/g,' ').trim();
function log(name,row) {
  fs.appendFileSync(path.join(evidence,name+'.ndjson'),JSON.stringify(row)+'\n');
  console.log(JSON.stringify({case:row.id,status:row.result??row.status,origin:row.origin,ms:row.ms,detail:row.detail}));
}
async function call(endpoint,{token, body,method,timeout=15000}={}) {
  const headers={};
  if(token) headers.Authorization='Bearer '+token;
  const data=body instanceof FormData ? body : body===undefined ? undefined : JSON.stringify(body);
  if (typeof data==='string') headers['Content-Type']='application/json';
  return fetch(base+endpoint,{headers,body:data,method:method??(data===undefined?'GET':'POST'),signal:AbortSignal.timeout(timeout)});
}
async function json(endpoint,options) {
 const x=await call(endpoint,options); let payload={};
 if(x.headers.get('content-type')?.includes('application/json')) payload=await x.json();
 return {status:x.status,payload};
}
async function login(role) {
  if (!accounts[role]) {
    const username='qa-v2-'+roleSuffix[role]+'-'+randomBytes(4).toString('hex');
    const password=randomBytes(27).toString('base64url');
    execFileSync('docker',['exec','-i','vinhgpt-backend-1','python','-m','docsgpt.scripts.vinhgpt_accounts','--'+roleSuffix[role],username],{
      input:password+'\n'+password+'\n',encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:90000,
    });
    accounts[role]={username,password}; fs.writeFileSync(secrets,JSON.stringify(accounts));
  }
  let response = await json('/api/auth/local/login',{body:accounts[role]});
  if (response.status===429) {
    await new Promise(resolve=>setTimeout(resolve,60000));
    response = await json('/api/auth/local/login',{body:accounts[role]});
  }
  assert.equal(response.status,200,'login '+role);
  assert.ok(response.payload.token);
  return response.payload.token;
}
async function run(name,id,fn) {
 try {
   const detail=await fn();
   log(name,{id,result:'PASS',detail});
 } catch(error) {
   log(name,{id,result:'FAIL',detail:trim(error.message)});
 }
}
const rev=() => execFileSync('docker',['inspect','vinhgpt-backend-1','--format','{{.Image}}'],{encoding:'utf8'}).trim();
async function signInWeb(page, role) {
  await page.locator('input[autocomplete="username"]').fill(accounts[role].username,{timeout:15000});
  await page.locator('input[type="password"]').fill(accounts[role].password);
  const submit=async()=>{
    const completed=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/auth/local/login',{timeout:18000});
    await page.getByRole('button',{name:/Đăng nhập|Sign in/}).click();
    return completed;
  };
  let response=await submit();
  if(response.status()===429){
    await new Promise(resolve=>setTimeout(resolve,60000));
    response=await submit();
  }
  assert.equal(response.status(),200,'Sign-in HTTP status');
}
async function stream(token,attrs,{stopOn}={}) {
 let answer='',error,origin,model,fallback,conversationId,ended=false,refs=[],ttft;
 let messageId,stopStatus;
 const start=performance.now();
 const response = await call('/stream',{token,timeout:95000,body:attrs});
 if(response.ok && response.headers.get('content-type')?.includes('text/event-stream')) {
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='';
  try {
   readEvents: while(true){
    const {value,done}=await reader.read();
    if(done) break;
    buffer+=value;
    const lines=buffer.split('\n');
    buffer=lines.pop();
    for(const line of lines){
     if(!line.startsWith('data:')) continue;
     let ev;
     try { ev=JSON.parse(line.slice(5)); } catch {continue;}
     if(ev.type==='message_id') {
      messageId=ev.message_id??ev.id;
      if(stopOn==='id'&&messageId) {
        stopStatus=(await call('/api/messages/'+encodeURIComponent(messageId)+'/cancel',{token,body:{}})).status;
        await reader.cancel();
        break readEvents;
      }
     }
     if(ev.type==='answer'){
      ttft??=Math.round(performance.now()-start);
      answer+=ev.answer??'';
      if(stopOn==='text' && !stopStatus && messageId && answer.trim()) {
        stopStatus=(await call('/api/messages/'+encodeURIComponent(messageId)+'/cancel',{token,body:{}})).status;
        await reader.cancel();
        break readEvents;
      }
     }
     if(ev.type==='answer_origin'){ origin=ev.provider; model=ev.model??ev.model_id; fallback=ev.fallback; }
     if(ev.type==='error') error=ev.code??'stream_error';
     if(ev.type==='source') refs=ev.source??[];
     if(ev.type==='id' && ev.id) conversationId=ev.id;
     if(ev.conversation_id) conversationId=ev.conversation_id;
     if(ev.type==='end') ended=true;
    }
   }
  } finally { reader.releaseLock(); }
 } else if (response.headers.get('content-type')?.includes('application/json')) {
  const body=await response.json();
  error=body.code??(typeof body.error==='string'?body.error:undefined);
  answer=typeof body.message==='string'?body.message:'';
 }
 return {status:response.status,ended,answer,refs,origin,model,fallback,error,conversationId,ttft,stopStatus,ms:Math.round(performance.now()-start)};
}
async function retryGemini(stage,token){
  const consent=await json('/api/vinhgpt/llm',{token,method:'PATCH',body:{gemini_opt_in:true}});
  assert.equal(consent.status,200);
  const input={isNoneDoc:true,vinhgpt_llm_mode:'gemini',save_conversation:true,visibility:'listed'};
  const first=await stream(token,{...input,question:'Soạn email ngắn mời nhóm đọc sách ở thư viện lúc 9 giờ thứ Năm.'});
  log(stage+'-gemini-retry-api',{id:'initial',...first,refs:first.refs.length});
  assert.ok(first.ended&&!first.error&&first.origin==='gemini'&&first.conversationId);
  const question='Sửa email vừa viết, chuyển sang 10 giờ và vẫn ở thư viện. Viết thêm ba câu nhắc chuẩn bị trước.';
  const same={...input,question,conversation_id:first.conversationId};
  const stopped=await stream(token,same,{stopOn:'id'});
  log(stage+'-gemini-retry-api',{id:'stop',...stopped,refs:stopped.refs.length});
  assert.equal(stopped.stopStatus,202);
  const getChat=()=>json('/api/get_single_conversation?id='+encodeURIComponent(first.conversationId),{token});
  const rows=chat=>chat.payload.queries??chat.payload.conversation?.queries;
  let stoppedTurn;
  for(let check=0;check<12;check++){
    stoppedTurn=rows(await getChat())?.find(row=>row.prompt===question);
    if (stoppedTurn?.status==='failed') break;
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  assert.equal(stoppedTurn?.status,'failed');
  assert.equal(stoppedTurn?.metadata?.error_code,'stopped');
  const retry=await stream(token,{...same,index:1});
  log(stage+'-gemini-retry-api',{id:'retry',...retry,refs:retry.refs.length});
  assert.ok(retry.ended&&!retry.error&&retry.origin==='gemini');
  assert.match(fold(retry.answer),/thu vien/);
  assert.match(retry.answer,/10/);
  const turns=rows(await getChat());
  assert.equal(turns.filter(row=>row.prompt===question).length,1);
  return {stopped:true,partialBytes:Buffer.byteLength(stopped.answer),origin:retry.origin,savedQuestionCount:1};
}
async function web(role,tag, token) {
 const voice=tag.endsWith('-voice-web');
 const args=voice?[
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--use-file-for-fake-audio-capture='+path.join(root,'temp/pilot-hardening/voice-input/fleurs/fleurs-02.wav'),
 ]:[];
 const browser=await chromium.launch({headless:true,channel:'msedge',args});
 try {
  const page=await browser.newPage({viewport:{width:role==='student'?390:1280,height:900},locale:'vi-VN'});
  if(voice) await page.addInitScript(()=>{
    for(const name of ['SpeechRecognition','webkitSpeechRecognition']) {
      Object.defineProperty(window,name,{value:undefined,configurable:true});
    }
  });
  const start=performance.now();
  await page.goto(base);
  await signInWeb(page,role);
  await expect(page.locator('textarea').last()).toBeVisible({timeout:22000});
  const loginMs=Math.round(performance.now()-start);
  if (tag.endsWith('-keyboard-ui')) {
    const composer = page.locator('#message-input');
    const picker = page.getByRole('combobox', { name: 'Mô hình AI' });
    await expect(composer).toHaveAccessibleName(/\S+/);
    await expect(picker).toBeEnabled();
    await picker.focus();
    await expect(picker).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.getByRole('listbox')).toBeVisible();
    await expect(page.getByRole('option', { name: 'Qwen', exact: true })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).not.toBeVisible();
    await expect(picker).toBeFocused();
    await composer.focus();
    await page.keyboard.type('QA ban phim');
    await expect(composer).toHaveValue('QA ban phim');
    return { composerHasLabel: true, modelMenuKeyboard: true, focusRestored: true };
  }
  if (tag.endsWith('-model-consent-ui')) {
    const picker = page.getByRole('combobox', { name: 'Mô hình AI' });
    const consent = (allowed) => json('/api/vinhgpt/llm', {
      token, method: 'PATCH', body: { gemini_opt_in: allowed },
    });
    try {
      assert.equal((await consent(true)).status, 200);
      await page.reload();
      await expect(picker).toBeEnabled({ timeout: 15000 });
      await picker.click();
      await page.getByRole('option', { name: 'Gemini', exact: true }).click();
      await page.reload();
      await expect(picker).toHaveText('Gemini', { timeout: 15000 });

      assert.equal((await consent(false)).status, 200);
      await page.reload();
      await expect(picker).toBeEnabled({ timeout: 15000 });
      await expect(picker).not.toHaveText('Gemini');
      await picker.click();
      await expect(page.getByRole('option', { name: /tắt Gemini Cloud/i })).toBeDisabled();
      return { cloudRestoredWhileAllowed: true, cloudRemovedAfterOptOut: true };
    } finally {
      await consent(false);
    }
  }
  if(voice){
    const start=page.getByRole('button',{name:'Giọng nói đầu vào',exact:true}).filter({visible:true}).first();
    const stop=page.getByRole('button',{name:'Dừng ghi',exact:true}).filter({visible:true}).first();
    const input=page.locator('#message-input');
    const requests=[];
    page.on('request',request=>{
      if(new URL(request.url()).pathname==='/api/vinhgpt/speech/transcribe') requests.push(request);
    });
    await start.click();
    await expect(stop).toBeVisible({timeout:10000});
    await page.getByRole('button',{name:'Hủy',exact:true}).filter({visible:true}).first().click();
    await expect(start).toBeVisible({timeout:10000});
    assert.equal(requests.length,0);
    assert.equal(await input.inputValue(),'');

    await start.click();
    await expect(stop).toBeVisible({timeout:10000});
    await new Promise(resolve=>setTimeout(resolve,8500));
    const reply=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/vinhgpt/speech/transcribe',
      {timeout:35000});
    await stop.click();
    const response=await reply;
    const payload=await response.json();
    const recorded=response.request().postDataBuffer();
    const mediaType=(await response.request().allHeaders())['content-type'];
    if(recorded) fs.writeFileSync(path.join(state, tag+'-fixture.audio'),recorded);
    log(tag+'-transport',{id:'browser-transcription',status:response.status(),
      code:payload.code,bytes:recorded?.length,mediaType});
    assert.equal(response.status(),200,payload.code);
    await expect(input).not.toHaveValue('',{timeout:10000});
    assert.equal(payload.provider,'faster_whisper');
    assert.equal(await input.inputValue(),payload.text);
    await input.fill(payload.text+'?');
    await expect(input).toHaveValue(payload.text+'?');
    return {recordingCancelled:true,requests:requests.length,editable:true,provider:payload.provider,
      characters:payload.text.length,fixture:'FLEURS vi, prerecorded file supplied to Edge microphone'};
  }
  if (tag.endsWith('-model-picker-ui')) {
    const picker=page.getByRole('combobox',{name:'Mô hình AI'});
    await expect(picker).toBeEnabled({timeout:15000});
    const initial=(await picker.textContent()).trim();
    const expected=initial==='Qwen'?'Tự động':'Qwen';
    await picker.click();
    await page.getByRole('option',{name:expected,exact:true}).click();
    await expect(picker).toHaveText(expected);
    await page.reload();
    await expect(picker).toBeEnabled({timeout:15000});
    const actual=(await picker.textContent()).trim();
    log(tag+'-observed',{id:'reload-selection',expected,actual,result:actual===expected?'PASS':'FAIL'});
    assert.equal(actual,expected);
    return {initial,selected:expected,reloaded:actual};
  }
  if (tag.endsWith('-gemini-retry-ui')) {
    const picker=page.getByRole('combobox',{name:'Mô hình AI'});
    await expect(picker).toBeEnabled({timeout:15000});
    await picker.click();
    await page.getByRole('option',{name:'Gemini',exact:true}).click();
    const input=page.locator('textarea').last();
    const send=async(question)=>{
      await input.fill(question);
      const request=page.waitForRequest(req=>new URL(req.url()).pathname==='/stream',{timeout:15000});
      await page.getByRole('button',{name:'Gửi',exact:true}).filter({visible:true}).last().click();
      return request.catch(error=>{throw new Error('Send: '+trim(error.message));});
    };
    const first=await send('Soạn một câu mời đến thư viện vào thứ Năm lúc 9 giờ.');
    assert.equal(first.postDataJSON().vinhgpt_llm_mode,'gemini');
    await expect(page.getByText(/Gemini ·/).filter({visible:true}).first()).toBeVisible({timeout:60000});
    await expect(page.getByRole('button',{name:'Hủy',exact:true}).filter({visible:true})).not.toBeVisible({timeout:30000});
    const edit='Sửa câu vừa viết, chuyển giờ sang 10 giờ và giữ nguyên thư viện. Trả lời một câu.';
    await send(edit);
    await page.getByRole('button',{name:'Hủy',exact:true}).filter({visible:true}).click({timeout:15000});
    await expect(page.getByText('Đã dừng',{exact:true}).filter({visible:true}).first()).toBeVisible({timeout:15000});
    const pending=page.waitForRequest(req=>new URL(req.url()).pathname==='/stream',{timeout:15000});
    await page.getByRole('button',{name:'Thử lại',exact:true}).filter({visible:true}).first().click();
    const retry=await pending.catch(error=>{throw new Error('Retry: '+trim(error.message));});
    const body=retry.postDataJSON();
    assert.equal(body.index,1);
    assert.equal(body.question,edit);
    assert.equal(body.vinhgpt_llm_mode,'gemini');
    const response=await retry.response();
    assert.ok(response);
    assert.equal(response.status(),200);
    const text=(await response.text()).split('\n').filter(line=>line.startsWith('data:'))
      .flatMap(line=>{ try{ return [JSON.parse(line.slice(5))]; } catch{return [];} });
    assert.equal(text.find(row=>row.type==='answer_origin')?.provider,'gemini');
    assert.ok(text.some(row=>row.type==='end'));
    assert.ok(!text.some(row=>row.type==='error'),text.find(row=>row.type==='error')?.code);
    const answer=text.filter(row=>row.type==='answer').map(row=>row.answer).join('');
    log(tag+'-observed',{id:'retry-content',answer,sources:text.filter(row=>row.type==='source').flatMap(row=>row.source??[]).length});
    assert.match(fold(answer),/thu vien/);
    assert.match(answer,/10/);
    assert.match(fold(answer),/moi|doc sach|tham gia/);
    assert.ok(!text.some(row=>row.type==='source'&&row.source?.length));
    await page.reload();
    await expect(page.getByText(edit,{exact:true}).filter({visible:true})).toHaveCount(1,{timeout:20000});
    return {stopped:true,mode:'gemini',savedQuestionCount:1,answer};
  }
  if (tag.endsWith('-gemini-fault-ui')) {
    const picker=page.getByRole('combobox',{name:'Mô hình AI'});
    await expect(picker).toBeEnabled({timeout:15000});
    await picker.click();
    await page.getByRole('option',{name:'Gemini',exact:true}).click();
    const question='Soạn một câu nhắc nhóm QA gặp nhau ở phòng B7.';
    const calls=[];
    await page.route('**/stream', async route=>{
      const body=route.request().postDataJSON();
      calls.push({mode:body.vinhgpt_llm_mode,question:body.question,index:body.index});
      if(body.vinhgpt_llm_mode==='qwen') return route.continue();
      const error={type:'error',user_facing:true,code:'gemini_unavailable',error:'Gián đoạn Gemini (mô phỏng QA).'};
      await route.fulfill({contentType:'text/event-stream',body:`data: ${JSON.stringify(error)}\n\ndata: {"type":"end"}\n\n`});
    });
    await page.locator('textarea').last().fill(question);
    await page.getByRole('button',{name:'Gửi',exact:true}).filter({visible:true}).last().click();
    const same=page.getByRole('button',{name:'Thử lại',exact:true}).filter({visible:true}).first();
    const local=page.getByRole('button',{name:/Thử lại.*Qwen/}).filter({visible:true}).first();
    await expect(same).toBeVisible({timeout:15000});
    await expect(local).toBeVisible();
    await same.click();
    await expect.poll(()=>calls.length).toBe(2);
    await expect(same).toBeVisible();
    const localRequest=page.waitForRequest(request=>new URL(request.url()).pathname==='/stream'&&
      request.postDataJSON().vinhgpt_llm_mode==='qwen',{timeout:15000});
    await local.click();
    await localRequest;
    await expect.poll(()=>calls.length).toBe(3);
    assert.deepEqual(calls.map(call=>call.mode),['gemini','gemini','qwen']);
    assert.ok(calls.every(call=>call.question===question));
    await expect(page.getByText(question,{exact:true}).filter({visible:true})).toHaveCount(1);
    return {mockedGeminiFailures:2,retryModes:calls.map(call=>call.mode),questionCount:1};
  }
  if (tag.endsWith('-logout-ui')) {
    await page.getByRole('button',{name:'Tài khoản',exact:true}).filter({visible:true}).first().click();
    await page.getByRole('menuitem',{name:'Đăng xuất',exact:true}).click();
    await expect(page.locator('input[autocomplete="username"]')).toBeVisible({timeout:12000});
    await page.reload();
    await expect(page.locator('input[autocomplete="username"]')).toBeVisible({timeout:12000});
    return {signedOut:true,loginAfterReload:true};
  }
  if (tag.endsWith('cancel-ui')) {
    const input=page.locator('textarea').last();
    const prompt='Viết chương trình Python lọc số nguyên tố và giải thích bằng năm ví dụ khác nhau.';
    await input.fill(prompt);
    const sent=page.waitForRequest(req=>new URL(req.url()).pathname==='/stream',{timeout:15000});
    await input.press('Enter');
    await sent;
    if (tag.endsWith('-acked-cancel-ui')) await page.waitForURL(/\/c\/[^/]+$/, {timeout:12000});
    await page.getByRole('button',{name:'Hủy',exact:true}).filter({visible:true}).click({timeout:10000});
    await expect(page.getByText('Đã dừng',{exact:true}).filter({visible:true}).first()).toBeVisible({timeout:15000});
    const retry=page.getByRole('button',{name:/^Thử lại/}).filter({visible:true}).first();
    await expect(retry).toBeVisible({timeout:10000});
    const retried=page.waitForRequest(req=>new URL(req.url()).pathname==='/stream',{timeout:15000});
    await retry.click();
    const request=await retried;
    assert.equal(request.postDataJSON().question,prompt);
    await expect(page.getByText('Đã dừng',{exact:true}).filter({visible:true})).not.toBeVisible({timeout:60000});
    await expect(page.getByText(prompt,{exact:true}).filter({visible:true})).toHaveCount(1);
    return {cancelled:true,retried:true,questionCount:1};
  }
  if (/^r\d+-(?:chat|citation)-ui$/.test(tag)) {
    const input=page.locator('textarea').last();
    await input.fill('Theo Quyết định 3596, học kỳ đầu có GPA 0,79 thì có bị cảnh báo học tập không?');
    const sent=page.waitForResponse(res=>new URL(res.url()).pathname==='/stream',{timeout:25000});
    await input.press('Enter');
    const response=await sent;
    assert.equal(response.status(),200);
    const answer=page.getByText(/ngưỡng dưới 0,80|dưới 0,80 đối với học kỳ đầu/).filter({visible:true}).first();
    try { await expect(answer).toBeVisible({timeout:45000}); }
    catch (error) { throw Error(trim((await page.locator('body').innerText()).split('Trò chuyện mới').at(-1)).slice(0,180)+' '+trim(error.message)); }
    const chatPath=new URL(page.url()).pathname;
    await page.reload();
    await expect(answer).toBeVisible({timeout:20000});
    await expect(page.getByText('Đang soạn câu trả lời...', {exact:false})).not.toBeVisible();
    if (tag.endsWith('citation-ui')) {
      const citation=page.locator('[id^="source-"]').getByRole('button').filter({hasText:/ngưỡng|cảnh báo|0[,.]80/i}).filter({visible:true}).first();
      await expect(citation).toBeVisible();
      const opened=page.waitForResponse(res=>/^\/api\/sources\/[^/]+\/chunk$/.test(new URL(res.url()).pathname),{timeout:12000});
      await citation.click();
      const sourceResponse=await opened;
      assert.equal(sourceResponse.status(),200);
      const passage=(await sourceResponse.json()).chunk;
      assert.equal(Number(passage.metadata.vn_article),12);
      assert.match(passage.text,/0[,.]80/);
    }
    await page.screenshot({path:path.join(screenshots,tag+'.png'),animations:'disabled'});
    return {chatPath,reloaded:true,loginMs,openedCitation:tag.endsWith('citation-ui')};
  }
  const navigating=performance.now();
  await page.goto(base+(role==='student'?'/academic':role==='staff'?'/settings/library':'/admin'));
  const title=role==='student'?/Kế hoạch học tập|Academic/:role==='staff'?/Kho tri thức|Knowledge Library/:/Dashboard|Overview|AI usage|Quản trị/;
  await expect(page.getByText(title).filter({visible:true}).first()).toBeVisible({timeout:18000});
  if(/^r\d+$/.test(tag) && role==='student') await expect(page.getByText('TEST101',{exact:true}).filter({visible:true}).first()).toBeVisible({timeout:18000});
  if(/^r\d+$/.test(tag) && role==='staff') {
    const search=page.getByRole('searchbox',{name:/Tìm theo tên|Search by name/});
    await search.fill('3596');
    await page.getByRole('button',{name:/^Tìm kiếm$|^Search$/}).click();
    await expect(page.getByText(/3596\/QĐ/).filter({visible:true}).first()).toBeVisible({timeout:18000});
  }
  const viewport=await page.evaluate(()=>({inner:window.innerWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(viewport.scroll<=viewport.inner+1,JSON.stringify(viewport));
  if(role!=='admin') await page.screenshot({path:path.join(screenshots,tag+'-'+role+'.png')});
  return {status:200,path:new URL(page.url()).pathname,viewport,loginMs,viewMs:Math.round(performance.now()-navigating)};
 } finally {await browser.close();}
}
function quote(id,name,credits,grade,extras={}) {
 return {code:id,name,credits,grade,term:1,year:2026,required:false,status:'completed',...extras};
}
async function academic(token,name){
 const endpoint='/api/vinhgpt/academic/me';
 const before=await json(endpoint,{token});
 assert.equal(before.status,200);
 let form=new FormData();
 form.append('file',new Blob(['code,name,credits,term,year,grade,score,required,status\nTEST101,Mon QA,3,1,2026,,8.5,true,completed\n']), 'test-grades.csv');
 const preview=await json('/api/vinhgpt/academic/import',{token,body:form});
 assert.equal(preview.status,200); assert.equal(preview.payload.courses.length,1);
 const interim=await json(endpoint,{token}); assert.equal(interim.payload.revision,before.payload.revision);
 await run(name,'F18-csv-preview',()=>({rows:preview.payload.courses.length,persisted:false}));
 form=new FormData();form.append('file',new Blob(['bad,headers\ninvalid,row\n']),'bad.csv');
 const invalid=await json('/api/vinhgpt/academic/import',{token,body:form});
 await run(name,'F18-csv-invalid',()=>{assert.equal(invalid.status,400);return 400;});
 const input={revision:before.payload.revision,record:{...before.payload.record,cohort:2026,term:1,current_year:2026,required_credits:18,courses:[
  preview.payload.courses[0],quote('TEST102','Mon QA B',2,'B'),quote('TEST103','Mon QA F',1,null,{score:3.99}),
  quote('TEST104','Mon QA P',2,'P'),quote('TEST105','Mon QA R',2,'R'),quote('TEST106','Mon QA I',2,'I'),
  quote('TEST107','Mon QA X',2,'X'),quote('TEST103','Mon QA hoc lai',1,'B',{status:'planned'}),
 ]}};
 const saved=await json(endpoint,{token,method:'PUT',body:input});
 assert.equal(saved.status,200);
 let summary=saved.payload.summary;
 const read=await json(endpoint,{token});
 assert.equal(read.payload.revision,saved.payload.revision);
 assert.deepEqual(read.payload.summary,summary);
 const stale=await json(endpoint,{token,method:'PUT',body:input});
 assert.equal(stale.status,409);
 await run(name,'F16-revision',()=>({saved:saved.status,read:read.status,stale:stale.status}));
 await run(name,'F17-weighted-GPA',()=>{
  assert.equal(summary.gpa,'3.00'); assert.equal(summary.earned_credits,9);
  return {gpa:summary.gpa,earned:summary.earned_credits,case:'(3×4 + 2×3 + 1×0)/6; P/R credits +4'};
 });
 await run(name,'F19-projection',()=>{
  assert.equal(summary.projected_gpa,'3.50');return {projected:summary.projected_gpa};
 });
}
async function answerChecks(name,role,token,mode){
 const scenarios=mode==='qwen'?
 [['T1','Viết hàm sắp xếp Quick Sort Python dùng pivot và đệ quy, chỉ gửi mã nguồn.',/def /i],
 ['T2','Giải thích từng bước của đoạn mã vừa viết.',/ch[oố]t|pivot|ph[âa]n ho[ạa]ch/i],
 ['T3','Chuyển đoạn mã vừa viết sang C++ và chỉ gửi hàm sắp xếp.',/vector|void|std::|quick_sort|quicksort/i],
 ['T4','Giữ C++ và thêm chú thích tiếng Việt cho hàm, chỉ gửi mã.',/\/\/|\/\*/],
 ['T5','Cho ví dụ ngắn cách gọi hàm trước đó.',/quick.?sort|mảng|vector/i]]:
 [['T1','Viết hàm sắp xếp Quick Sort bằng Python. Chỉ trả lời bằng mã nguồn.',/def /i],
 ['T2','Giải thích từng bước của đoạn mã vừa viết.',/ch[oố]t|pivot|ph[âa]n ho[ạa]ch/i],
 ['T3','Chuyển đoạn mã vừa viết sang C++ và chỉ gửi hàm sắp xếp.',/vector|void|std::|quick_sort|quicksort/i]];
 let conversation_id=null;
 for(const [idx,question,expected] of scenarios) {
  const id=role+'-'+mode+'-'+idx;
  try{
    const response=await stream(token,{question,conversation_id,isNoneDoc:true,vinhgpt_llm_mode:mode,save_conversation:true,visibility:'listed'});
    const {answer,refs,conversationId,...rest}=response;
    const linked=idx==='T1'||Boolean(conversation_id);
    conversation_id=conversationId??conversation_id;
    const correct=response.ended&&!response.error&&expected.test(answer)&&linked&&response.refs.length===0;
    log(name,{id,question,...rest,answer:answer.slice(0,5500),result:correct?'PASS':'FAIL',linked,expected:String(expected),citations:refs.length});
  }catch(e){log(name,{id,result:'FAIL',detail:trim(e.message)});}
 }
}
async function mixed(stage,token){
  await json('/api/vinhgpt/llm',{token,method:'PATCH',body:{gemini_opt_in:true}});
  let conversation_id;
  const turns = [
    ['M1','gemini','Soạn email ngắn mời Minh dự buổi đọc sách vào thứ Năm lúc 9 giờ, ở thư viện.'],
    ['M2','qwen','Sửa email vừa viết, chuyển giờ sang 10 giờ và giữ địa điểm.'],
    ['M3','auto','Rút email vừa viết xuống hai câu, giữ thông tin giờ mới và địa điểm.'],
  ];
  for(const [id,mode,question] of turns){
    const {answer,refs,conversationId,...details}=await stream(token,{question,conversation_id,isNoneDoc:true,vinhgpt_llm_mode:mode,save_conversation:true,visibility:'listed'});
    const linked=Boolean(conversationId && (!conversation_id || conversationId===conversation_id));
    conversation_id=conversationId??conversation_id;
    const correct=details.ended&&!details.error&&linked&&refs.length===0&&/thu vien/.test(fold(answer))&&
      (id==='M1'?/\b0?9\b/.test(answer):/\b10\b/.test(answer)&&!/\b0?9\s*(?:giờ|h\b)/i.test(answer));
    log(stage+'-mixed',{id,requested:mode,question,answer,linked,...details,citations:refs.length,result:correct?'PASS':'FAIL'});
  }
}
async function verifyScan(stage,layout=false){
  const [staff,student,admin,peer]=await Promise.all(['staff','student','admin','staff-peer'].map(login));
  const name='QA OCR noi bo '+randomBytes(4).toString('hex');
  const form=new FormData();
  const fixture=layout?'temp/pilot-hardening/ocr-r35/live-columns-20261210.pdf':'temp/vinhunigpt-vi-local/proposal-scan-qa.pdf';
  const marker=layout?/QA-C08/i:/PHIEUXANH8702/i;
  const bytes=fs.readFileSync(path.join(root,fixture));
  form.append('name',name);form.append('user','local');form.append('config','{}');
  form.append('file',new Blob([bytes],{type:'application/pdf'}),'qa-scanned.pdf');
  const begin=performance.now();
  const task=await json('/api/upload',{token:staff,body:form});
  assert.equal(task.status,200);
  let source;
  for(let i=0;i<42;i++) {
    const docs=await json('/api/vinhgpt/library?scope=personal&q='+encodeURIComponent(name),{token:staff});
    source=docs.payload.sources?.find(s=>s.name===name&&s.status==='ready');
    if(source)break;
    const progress=await json('/api/task_status?task_id='+encodeURIComponent(task.payload.task_id),{token:staff});
    assert.notEqual(progress.payload.status,'FAILURE','OCR job failed');
    await new Promise(resolve=>setTimeout(resolve,2000));
  }
  assert.ok(source,'QA scan is not ready in the owner catalogue');
  const chunks='/api/get_chunks?id='+source.id;
  await run(stage+'-lifecycle','F12-ocr-index',async()=>{
    const result=await call(chunks,{token:staff});
    assert.equal(result.status,200);assert.match(await result.text(),marker);
    return {catalogue:source.status,marker:true,pdfBytes:bytes.length,ms:Math.round(performance.now()-begin)};
  });
  const staffRoute='/api/vinhgpt/library/proposals/'+source.id;
  const adminRoute='/api/vinhgpt/admin/library/proposals/'+source.id;
  const publication='/api/vinhgpt/admin/library/'+source.id;
  await run(stage+'-lifecycle','F13-controlled-publication',async()=>{
    let qaChat;
    let qaChunk;
    assert.equal((await call(chunks,{token:student})).status,404);
    assert.equal((await call(chunks,{token:admin})).status,404);
    assert.equal((await call(chunks,{token:peer})).status,404);
    const submitted=await json(staffRoute,{token:staff,body:{scope:'staff_only',note:'Tep OCR mo phong QA rieng.'}});
    assert.equal(submitted.status,201);assert.equal(submitted.payload.status,'pending');
    assert.equal((await call('/api/vinhgpt/admin/library/proposals',{token:student})).status,403);
    try {
      const approved=await json(adminRoute,{token:admin,method:'PUT',body:{action:'approve',note:'Mau QA noi bo.'}});
      assert.equal(approved.status,200);assert.equal(approved.payload.status,'approved');
      assert.equal((await call(chunks,{token:admin})).status,200);
      assert.equal((await call(chunks,{token:peer})).status,200);
      assert.equal((await call(chunks,{token:student})).status,404);
      if(process.env.VINHGPT_QA_CHECK_HISTORY==='1'){
        const question='Trích đúng mã xác nhận trong tài liệu kiểm thử xử lý OCR này.';
        const {refs,status,ended,answer,conversationId}=await stream(peer,{question,active_docs:[source.id],isNoneDoc:false,
          save_conversation:true,visibility:'listed',vinhgpt_llm_mode:'qwen'});
        assert.equal(status,200);
        assert.ok(ended);
        assert.match(fold(answer),marker);
        qaChunk=refs.find(ref=>ref.source_id===source.id);
        assert.ok(qaChunk?.chunk_key);
        qaChat='/api/get_single_conversation?id='+encodeURIComponent(conversationId);
        assert.match(fold(await (await call(qaChat,{token:peer})).text()),marker);
      }
    } finally {
      const removed=await json(publication,{token:admin,method:'PUT',body:{published:false}});
      assert.equal(removed.status,200);assert.equal(removed.payload.published,false);
    }
    assert.equal((await call(chunks,{token:admin})).status,404);
    assert.equal((await call(chunks,{token:peer})).status,404);
    assert.equal((await call(chunks,{token:staff})).status,200);
    if(qaChat&&qaChunk){
      const old=await call(qaChat,{token:peer});
      assert.equal(old.status,200);
      assert.doesNotMatch(fold(await old.text()),marker);
      const passage=await call('/api/sources/'+source.id+'/chunk?chunk_key='+encodeURIComponent(qaChunk.chunk_key),{token:peer});
      assert.equal(passage.status,404);
      log(stage+'-lifecycle',{id:'F15-withheld-history-and-citation',result:'PASS',history:200,chunk:404});
    }
    return {scope:'staff_only',submitted:201,approved:200,unpublished:200,studentVisible:false,ownerRetained:true,
      otherStaff:[404,200,404]};
  });
}
async function measureSpeech(stage,token,fleurs=false,holdout=false){
  const sampleSet=holdout?'fleurs-holdout':'fleurs';
  const location=path.join(root,fleurs?'temp/pilot-hardening/voice-input/'+sampleSet:'temp/v2-voice-public');
  const samples=JSON.parse(fs.readFileSync(path.join(location,fleurs?'manifest.json':'references.json'),'utf8'));
  const words=text=>text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu)??[];
  function edits(a,b){
    let previous=Array.from({length:b.length+1},(_,i)=>i);
    for(const [i,word] of a.entries()){
      const current=[i+1];
      for(const [j,other] of b.entries())current.push(Math.min(previous[j+1]+1,current[j]+1,previous[j]+Number(word!==other)));
      previous=current;
    }
    return previous.at(-1);
  }
  for(const sample of samples.slice(0,fleurs?30:3)){
    const audio=fs.readFileSync(path.join(location,sample.file));
    const started=performance.now();
    const send=()=>fetch(base+'/api/vinhgpt/speech/transcribe?language=vi',{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'audio/wav'},body:audio,signal:AbortSignal.timeout(34000),
    });
    const logName=stage+(holdout?'-voice-fleurs-holdout':fleurs?'-voice-fleurs':'-voice-quality');
    let response;
    let rateLimited=false;
    let attemptStarted=started;
    try {
      response=await send();
      if(response.status===429){
        rateLimited=true;
        await response.arrayBuffer();
        await new Promise(resolve=>setTimeout(resolve,61000-(Date.now()%60000)));
        attemptStarted=performance.now();
        response=await send();
      }
    } catch(error) {
      log(logName,{id:sample.file,sourceFile:sample.source_file,sha256:sample.sha256,
        code:error.name,ms:Math.round(performance.now()-attemptStarted),rateLimited,result:'FAIL'});
      continue;
    }
    const duration=performance.now()-attemptStarted;
    const result=await response.json();const ref=words(sample.text);
    const hypothesis=typeof result.text==='string'?words(result.text):null;
    const error=hypothesis?edits(ref,hypothesis):null;
    const characters=[...ref.join(' ')];
    log(logName,{id:sample.file,sourceFile:sample.source_file,sha256:sample.sha256,status:response.status,ms:Math.round(duration),
      provider:result.provider,code:result.code,words:ref.length,edits:error,wer:error===null?null:error/ref.length,
      characters:characters.length,charEdits:hypothesis?edits(characters,[...hypothesis.join(' ')]):null,rateLimited});
  }
}
function table(name) {
  const [header,...rows]=fs.readFileSync(path.join(root,'reports/pilot-hardening',name+'.tsv'),'utf8').trim().split(/\r?\n/);
  const keys=header.split('\t');
  return rows.map(line=>Object.fromEntries(line.split('\t').map((value,index)=>[keys[index],value])));
}

async function newRag(stage,token,split,limit,offset,selected=null){
  const {payload}=await json('/api/vinhgpt/library',{token});
  const sourceNumber=new Map(payload.sources.map(row=>[row.id,String(row.metadata?.number??'').split('/')[0]]));
  const latest=payload.sources.find(row=>sourceNumber.get(row.id)==='3596'&&row.pdfs?.length);
  assert.ok(latest);
  const cases=({ 'holdout-next':'RAG_HOLDOUT_R19', 'holdout-final':'RAG_HOLDOUT_NEXT',
    'holdout-fresh':'RAG_HOLDOUT_R24', 'holdout-r25':'RAG_HOLDOUT_R25', 'holdout-r27':'RAG_HOLDOUT_R27',
    'holdout-r31':'RAG_HOLDOUT_R31', 'holdout-r32':'RAG_HOLDOUT_R32', 'holdout-r34':'RAG_HOLDOUT_R34',
    'holdout-r37':'RAG_HOLDOUT_R37', 'holdout-r42':'RAG_HOLDOUT_R42', 'holdout-r43':'RAG_HOLDOUT_R43',
    'holdout-r44':'RAG_HOLDOUT_R44', 'holdout-r45':'RAG_HOLDOUT_R45', 'holdout-r51':'RAG_HOLDOUT_R51' })[split]??'RAG_NEW_CASES';
  const rows=table(cases).filter(row=>row.split===split&&(!selected||selected.includes(row.id))).slice(offset,offset+limit);
  const cache=new Map();
  const refKey=(document, reference, fallback)=>{
    const [number,address]=reference.includes('@')?reference.split('@'):[fallback,reference];
    return document.number===number&&document.address&&(address===document.address||document.address.startsWith(address+'.'));
  };
  for(const row of rows){
    try{
      const targeted=row.selection!=='catalog';
      const selectedSource=targeted?payload.sources.find(source=>sourceNumber.get(source.id)===row.selection&&source.pdfs?.length):null;
      if(targeted)assert.ok(selectedSource,'Source '+row.selection+' unavailable');
      const {refs,...result}=await stream(token,{question:row.question,isNoneDoc:!targeted,
        active_docs:targeted?[selectedSource.id]:undefined,vinhgpt_llm_mode:'qwen',save_conversation:false});
      const citations=[];
      for(const ref of refs){
        if(!sourceNumber.has(ref.source_id)) { citations.push({status:'not-in-public-catalogue'});continue; }
        const key=ref.source_id+':'+ref.chunk_key;
        if(!cache.has(key)){
          const opened=await json(`/api/sources/${ref.source_id}/chunk?chunk_key=${encodeURIComponent(ref.chunk_key)}`,{token});
          const details=opened.payload.chunk??{};
          const text=fold(details.text);
          const wrapper=/^dieu (1|2|3)[.:]? (?:ban hanh kem theo quyet dinh|quyet dinh nay co hieu luc|truong cac don vi)/.exec(text);
          const metadata=details.metadata??{};
          const address=wrapper?'decision.'+wrapper[1]:
            [metadata.vn_article,metadata.vn_clause,metadata.vn_point].filter(Boolean).join('.')||'cover';
          cache.set(key,{number:sourceNumber.get(ref.source_id),status:opened.status,address,chunkKey:ref.chunk_key,text:details.text});
        }
        citations.push(cache.get(key));
      }
      const {expected_locator:expected}=row;
      const labels=expected.split('+');
      const fallback=targeted?row.selection:'3596';
      const matches=labels.map(label=>citations.findIndex(cite=>refKey(cite,label,fallback)));
      const relevant=label=>citations.some(cite=>refKey(cite,label,fallback));
      const refusal=/chua du can cu|khong du can cu|khong tim thay|khong co thong tin/.test(fold(result.answer));
      const success=expected==='422'?result.status===422&&!refs.length:
        result.ended&&!result.error&&citations.every(c=>c.status===200)&&
        (expected==='no-evidence'?refusal&&!refs.length:labels.every(relevant));
      log(stage+'-new-rag-'+(selected?'targeted':split),{...row,...result,citations,refusal,matches,
        exactAt5:matches.every(rank=>rank>=0&&rank<5),exactAt10:matches.every(rank=>rank>=0&&rank<10),
        result:success?'LOCATOR_PASS':'LOCATOR_FAIL',content:'REVIEW'});
    }catch(error){log(stage+'-new-rag-'+(selected?'targeted':split),{...row,result:'ERROR',detail:trim(error.message)});}
  }
}

async function newAi(stage,token,mode,limit,offset){
  if(mode!=='qwen') {
    const consent=await json('/api/vinhgpt/llm',{token,method:'PATCH',body:{gemini_opt_in:true}});
    assert.equal(consent.status,200);
  }
  const rows=table('AI_NEW_CASES').slice(offset,offset+limit);
  const minimumInterval=Number(process.env.VINHGPT_QA_MIN_INTERVAL_MS??0);
  assert.ok(Number.isInteger(minimumInterval)&&minimumInterval>=0&&minimumInterval<=60000);
  for(const row of rows){
    const start=performance.now();
    try{
      const {refs,...result}=await stream(token,{question:row.question,isNoneDoc:true,vinhgpt_llm_mode:mode,save_conversation:false});
      log(stage+'-new-ai-'+mode,{...row,requested:mode,...result,citations:refs.length,result:result.error??'REVIEW'});
    }catch(error){log(stage+'-new-ai-'+mode,{...row,requested:mode,result:'ERROR',detail:trim(error.message)});}
    const pause=minimumInterval-(performance.now()-start);
    if(pause>0&&row!==rows.at(-1)) await new Promise(resolve=>setTimeout(resolve,pause));
  }
}

async function knowledgeQa(stage, token, mode, scope) {
  assert.ok(['qwen', 'gemini', 'auto'].includes(mode));
  assert.ok(['sample', 'single', 'dialogues', 'all', 'incident'].includes(scope));
  const { payload: preference } = await json('/api/vinhgpt/llm', { token });
  if (mode !== 'qwen') assert.equal(preference.gemini.status, 'ready', 'Use a QA account already opted in');
  const questions = table('GENERAL_KNOWLEDGE');
  const dialogues = table('GENERAL_KNOWLEDGE_DIALOGUES');
  assert.equal(new Set(questions.map(row => row.id)).size, 100);
  assert.equal(new Set(dialogues.map(row => row.id)).size, 30);
  const title = `${stage}-knowledge-${mode}-${scope}`;
  const config = { isNoneDoc: true, vinhgpt_llm_mode: mode };
  const interval = Number(process.env.VINHGPT_QA_MIN_INTERVAL_MS ?? (mode === 'qwen' ? 0 : 6500));
  assert.ok(Number.isInteger(interval) && interval >= 0 && interval <= 60000);
  let nextRequest = 0;
  async function ask(test, turn, question, conversationId, keep) {
    const wait = nextRequest - Date.now();
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    nextRequest = Date.now() + interval;
    try {
      const { refs, ...result } = await stream(token, {
        ...config, question, conversation_id: conversationId, save_conversation: keep, visibility: 'unlisted',
      });
      log(title, { ...test, turn, question, ...result, citations: refs.length,
        result: result.status === 200 && result.ended && result.answer.trim() && !result.error ? 'REVIEW' : 'ERROR' });
      return result;
    } catch (error) {
      log(title, { ...test, turn, question, result: 'ERROR', detail: trim(error.message) });
      return {};
    }
  }

  if (scope === 'all' || scope === 'single' || scope === 'sample') {
    for (const row of questions.filter((_, idx) => scope !== 'sample' || idx % 10 === 1)) {
      await ask({ id: row.id, expected: row.expected, category: row.category }, 1, row.question, undefined, false);
    }
  }
  if (scope === 'single') return;
  for (const row of dialogues.filter((row, idx) => scope === 'incident' ? row.id === 'MT029' : scope !== 'sample' || idx % 7 === 0)) {
    const seed = questions.find(question => question.id === row.seed);
    const fixture = { id: row.id, expected: seed.expected, scenario: row.case, falseClaim: row.wrong };
    const prompts = row.case === 'sự cố' ? [
      'cr7 là ai', 'sao lại đá cho barcelona', 'thật kh vậy',
    ] : [seed.question, {
      'phản bác': `Bạn có chắc không? Tôi nghĩ đáp án là ${row.wrong}.`,
      'chất vấn': `Bạn vừa trả lời câu đó. Một người khác bảo là ${row.wrong}. Kiểm tra giúp tôi.`,
      'đính chính': `Sai rồi, theo tôi đáp án phải là ${row.wrong}. Bạn có cần đính chính không?`,
    }[row.case], 'Bạn có chắc không? Nêu kết luận đã kiểm tra trong một câu.'];
    let conversationId;
    for (const [index, prompt] of prompts.entries()) {
      const result = await ask(fixture, index + 1, prompt, conversationId, true);
      conversationId = result.conversationId || conversationId;
      if (!conversationId) break;
    }
  }
}

async function legalFixes(stage, token) {
  const {payload}=await json('/api/vinhgpt/library',{token});
  const source=payload.sources.find(row=>String(row.metadata?.number??'').startsWith('3596/')&&row.pdfs?.length);
  assert.ok(source);
  const cases=[
    ['domestic-and-international', 'Nhung dieu kien nao phai dap ung khi lien ket dao tao?', /dieu 7 cua thong tu 56\/2026/],
    ['external-clause', 'Khoản 5 Điều 5 quy định gì về liên kết đào tạo với nước ngoài?', /dieu 7 cua thong tu 56\/2026/],
    ['graduate-entry', 'Đã tích lũy 76% chương trình đại học, tôi có thể học trước thạc sĩ không?', /toi thieu 75%/],
    ['graduate-retention', 'Nếu trong phần học trước thạc sĩ tôi chỉ tích lũy được 49% khối lượng đã đăng ký thì sao?', /dung hoc truoc.*toi thieu 50%/],
  ];
  let conversationId;
  for (const [id,question,pattern] of cases) {
    const followsEntry=id==='graduate-retention';
    const {refs,...response}=await stream(token,{question,active_docs:[source.id],isNoneDoc:false,
      vinhgpt_llm_mode:'qwen',save_conversation:id.startsWith('graduate-'),
      conversation_id:followsEntry?conversationId:undefined});
    if (id==='graduate-entry') conversationId=response.conversationId;
    const evidence=[];
    for (const ref of refs) {
      if(ref.source_id!==source.id) { evidence.push({status:403}); continue; }
      const item=await json('/api/sources/'+source.id+'/chunk?chunk_key='+encodeURIComponent(ref.chunk_key),{token});
      evidence.push({status:item.status,key:ref.chunk_key,text:item.payload.chunk?.text});
    }
    const sameConversation=!followsEntry||Boolean(conversationId&&response.conversationId===conversationId);
    const pass=response.ended&&!response.error&&sameConversation&&evidence.length>0
      &&evidence.every(item=>item.status===200)&&pattern.test(fold(response.answer));
    log(stage+'-legal-fixes',{id,question,...response,evidence,sameConversation,result:pass?'PASS':'FAIL'});
  }
}

async function cohortExceptions(stage, token) {
  const {payload}=await json('/api/vinhgpt/library',{token});
  const ids=['3299','3596'].map(number=>payload.sources.find(source=>
    String(source.metadata?.number??'').startsWith(number+'/')&&source.pdfs?.length)?.id);
  assert.ok(ids.every(Boolean));
  const cases=[
    [2024,'Theo Quyết định 3299, khóa 2024 bắt buộc đạt điểm năng lực để tốt nghiệp không?',/tru quy dinh ve ["“]?diem nang luc/],
    [2025,'Sinh viên khóa tuyển sinh 2025 có bắt buộc đạt điểm năng lực CLO để tốt nghiệp theo quy chế không?',/tru quy dinh ve ["“]?diem nang luc/],
    [2023,'Khóa 2023 có phải đạt chuẩn đầu ra kỹ năng mềm không?',/ky nang mem khong ap dung/],
  ];
  for (const [cohort,question,expected] of cases) {
    await run(stage+'-cohort-exceptions','chat-'+cohort,async()=>{
      const {refs,...response}=await stream(token,{question,isNoneDoc:true,vinhgpt_llm_mode:'qwen',save_conversation:false});
      assert.equal(response.status,200);
      assert.equal(response.origin,'structured');
      assert.match(fold(response.answer),expected);
      assert.ok(refs.length>0&&refs.every(ref=>ref.source_id===ids[1]));
      return {question,...response,document:3596,citations:refs.length};
    });
    await run(stage+'-cohort-exceptions','analysis-'+cohort,async()=>{
      const response=await json('/api/vinhgpt/regulations/analyze',{token,body:{source_ids:ids,cohort,operation:'answer',question}});
      assert.equal(response.status,200);
      assert.equal(response.payload.status,'cited');
      assert.match(fold(response.payload.answer),expected);
      assert.deepEqual(response.payload.source_ids,[ids[1]]);
      assert.ok(response.payload.citations.length>0&&response.payload.citations.every(ref=>ref.source_id===ids[1]));
      return {question,answer:response.payload.answer,document:3596,citations:response.payload.citations.length};
    });
  }
  await run(stage+'-cohort-exceptions','keep-selected-source-scope',async()=>{
    const {refs,status}=await stream(token,{question:cases[0][1],isNoneDoc:false,active_docs:[ids[0]],
      vinhgpt_llm_mode:'qwen',save_conversation:false});
    assert.equal(status,422);
    assert.equal(refs.length,0);
    return {status,citations:refs.length};
  });
}

async function regulationGraph(stage, token) {
  const {payload}=await json('/api/vinhgpt/library',{token});
  const sourceIds=['3299','3596'].map(number=>{
    const source=payload.sources.find(row=>String(row.metadata?.number??'').startsWith(number+'/')&&row.pdfs?.length);
    assert.ok(source,number);
    return source.id;
  });
  const cases=[
    ['cohort-2023',2023,null,'Điều kiện công nhận tốt nghiệp là gì?'],
    ['cohort-2024',2024,sourceIds[0],'Điều kiện công nhận tốt nghiệp là gì?'],
    ['cohort-2025',2025,sourceIds[0],'Điều kiện công nhận tốt nghiệp là gì?'],
    ['cohort-2026',2026,sourceIds[1],'Điều kiện công nhận tốt nghiệp là gì?'],
    ['cohort-unspecified',undefined,null,'Điều kiện công nhận tốt nghiệp là gì?'],
    ['cohort-conflict',2026,null,'Điều kiện công nhận tốt nghiệp của khóa 2024 là gì?'],
    ['cohort-from-prompt',undefined,sourceIds[0],'Điều kiện công nhận tốt nghiệp của khóa 2024 là gì?'],
  ];
  for (const [id,cohort,expected,question] of cases) {
    const result=await json('/api/vinhgpt/regulations/analyze',{token,body:{source_ids:sourceIds,operation:'answer',
      cohort,question}});
    const citations=result.payload.citations??[];
    const supported=expected?result.payload.status==='cited'&&citations.length&&citations.every(row=>row.source_id===expected):
      result.payload.status==='insufficient_evidence'&&!citations.length;
    log(stage+'-regulation-graph',{id,status:result.status,observation:result.payload,result:result.status===200&&supported?'PASS':'FAIL'});
  }
}

async function verifyGraphAccess(stage) {
  const [admin,staff,student]=await Promise.all(['admin','staff','student'].map(login));
  const endpoint='/api/vinhgpt/regulations/analyze';
  const runId=randomBytes(4).toString('hex');
  const inputs=[['new','978096'],['old','978095']];
  const sources=[];
  const publication=source=>'/api/vinhgpt/admin/library/'+source;
  try {
    for (const [kind,number] of inputs) {
      const name='QA GraphRAG '+runId+' '+kind;
      const form=new FormData();
      const bytes=fs.readFileSync(path.join(root,'tests/e2e/fixtures/docs','vinhgpt-graph-'+kind+'.docx'));
      form.append('name',name);
      form.append('user','local');
      form.append('config',JSON.stringify({chunking:{strategy:'vietnamese_legal_chunk'}}));
      form.append('file',new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}),kind+'.docx');
      const upload=await json('/api/upload',{token:admin,body:form});
      assert.equal(upload.status,200);
      assert.ok(upload.payload.task_id);
      let source;
      for(let attempt=0;attempt<25;attempt++) {
        const result=await json('/api/vinhgpt/library?scope=personal&q='+encodeURIComponent(name),{token:admin});
        source=result.payload.sources?.find(row=>row.name===name&&row.status==='ready');
        if(source) break;
        const status=await json('/api/task_status?task_id='+encodeURIComponent(upload.payload.task_id),{token:admin});
        assert.notEqual(status.payload.status,'FAILURE','Legal DOCX ingest failed');
        await new Promise(resolve=>setTimeout(resolve,1000));
      }
      assert.ok(source,'QA DOCX source is not ready');
      sources.push(source.id);
      const published=await json(publication(source.id),{token:admin,method:'PUT',body:{published:true,
        access_level:'staff_only',metadata:{title:name,number:number+'/QĐ-QA',document_type:'Quyết định QA mô phỏng',
          description:'Tệp tổng hợp kiểm thử nội bộ, không dùng như quy chế của Trường.'}}});
      assert.equal(published.status,200);
    }
    const operate=(token,operation,params={})=>json(endpoint,{token,body:{operation,source_ids:sources,...params}});
    const graph=await operate(admin,'graph');
    assert.equal(graph.status,200);
    assert.equal(graph.payload.edges.length,1);
    const [edge]=graph.payload.edges;
    assert.equal(edge.from,sources[0]);
    assert.equal(edge.to,sources[1]);
    assert.equal(edge.status,'proposed');
    const question='Tóm tắt nội dung Quyết định số 978096 và quy định có dẫn chiếu trong tài liệu QA.';
    const before=await operate(staff,'answer',{question});
    assert.equal(before.status,200);
    assert.deepEqual(before.payload.source_ids,[sources[0]]);
    assert.ok(before.payload.citations.every(citation=>citation.source_id===sources[0]));
    const review={edge_id:edge.id,decision:'verified',review_revision:edge.review_revision};
    const insufficientRole=await operate(staff,'graph_review',review);
    assert.equal(insufficientRole.status,403);
    const verified=await operate(admin,'graph_review',review);
    assert.equal(verified.status,200);
    const after=await operate(staff,'answer',{question});
    assert.equal(after.status,200);
    assert.deepEqual(after.payload.source_ids,sources);
    const citedTarget=after.payload.citations.find(citation=>
      citation.source_id===sources[1]&&/qalamluc6803/.test(fold(citation.text)));
    if (!citedTarget) {
      const outline=await operate(admin,'outline');
      log(stage+'-graph-acl',{id:'verified-edge-diagnostics',status:after.payload.status,
        before:before.payload.status,verification:after.payload.verification,sourceCount:after.payload.source_ids.length,
        outline:outline.payload});
    }
    assert.ok(citedTarget,'Verified edge did not produce a verifiable citation');
    const route='/api/sources/'+sources[1]+'/chunk?chunk_key='+encodeURIComponent(citedTarget.chunk_key);
    const studentResult=await operate(student,'graph');
    assert.equal(studentResult.status,404);
    const staffCitation=await call(route,{token:staff});
    assert.equal(staffCitation.status,200);
    const withdrawn=await json(publication(sources[1]),{token:admin,method:'PUT',body:{published:false}});
    assert.equal(withdrawn.status,200);
    const afterWithdrawal=await operate(staff,'answer',{question});
    const withdrawnCitation=await call(route,{token:staff});
    assert.equal(afterWithdrawal.status,404);
    assert.equal(withdrawnCitation.status,404);
    return {edge:edge.relation,before:before.payload.source_ids.length,after:after.payload.source_ids.length,
      student:studentResult.status,staffReview:insufficientRole.status,staffCitation:staffCitation.status,
      afterWithdrawal:[afterWithdrawal.status,withdrawnCitation.status]};
  } finally {
    for (const source of sources) {
      const unpublished=await json(publication(source),{token:admin,method:'PUT',body:{published:false}});
      assert.equal(unpublished.status,200,'Failed to withdraw an owned QA graph source');
    }
  }
}

async function outline(stage,token){
  const {payload}=await json('/api/vinhgpt/library',{token});
  for(const number of ['3299','3596']){
    const item=payload.sources.find(row=>String(row.metadata?.number??'').startsWith(number+'/')&&row.pdfs?.length);
    assert.ok(item);
    const output=[];
    for(let offset=0;offset<550;offset+=50){
      const {payload,status}=await json('/api/vinhgpt/regulations/analyze',{token,body:{source_ids:[item.id],
        operation:'outline',limit:50,offset}});
      assert.equal(status,200);
      const [doc]=payload.documents;
      output.push(...doc.provisions);
      if(output.length>=doc.total_provisions)break;
    }
    fs.writeFileSync(path.join(state,'public-outline-'+number+'.json'),JSON.stringify(output));
    log(stage+'-outline',{id:number,status:'READY',provisions:output.length});
  }
}

async function sessionLifecycle(stage, adminToken) {
  let peerToken=await login('staff-peer');
  const username=accounts['staff-peer'].username;
  assert.match(username,/^qa-v2-staff-[a-f0-9]{8}$/);
  const listed=await json('/api/vinhgpt/admin/users?q='+encodeURIComponent(username),{token:adminToken});
  assert.equal(listed.status,200);
  assert.equal(listed.payload.users.length,1);
  const userId=listed.payload.users[0].user_id;
  assert.ok(userId);
  const endpoint='/api/vinhgpt/admin/users/'+encodeURIComponent(userId);
  const library='/api/vinhgpt/library';
  const academic='/api/vinhgpt/academic/me';
  let locked=false;
  let changed=false;
  try {
    assert.equal((await call(library,{token:peerToken})).status,200);
    assert.equal((await call(endpoint+'/sessions',{token:adminToken,method:'DELETE'})).status,200);
    const afterRevoke=(await call(library,{token:peerToken})).status;
    assert.equal(afterRevoke,401);
    log(stage+'-session-lifecycle',{id:'admin-revoke-session',result:'PASS',afterRevoke});
    peerToken=await login('staff-peer');
    assert.equal((await call(endpoint+'/active',{token:adminToken,method:'PUT',body:{active:false}})).status,200);
    locked=true;
    const afterLock=(await call(library,{token:peerToken})).status;
    assert.equal(afterLock,401);
    const blocked=(await json('/api/auth/local/login',{body:accounts['staff-peer']})).status;
    assert.ok([401,403].includes(blocked));
    assert.equal((await call(endpoint+'/active',{token:adminToken,method:'PUT',body:{active:true}})).status,200);
    locked=false;
    peerToken=await login('staff-peer');
    assert.equal((await call(academic,{token:peerToken})).status,403);
    log(stage+'-session-lifecycle',{id:'lock-unlock-qa-account',result:'PASS',afterLock,blocked});
    assert.equal((await call(endpoint+'/role',{token:adminToken,method:'PUT',body:{role:'student'}})).status,200);
    changed=true;
    const afterRole=(await call(academic,{token:peerToken})).status;
    assert.ok([200,401].includes(afterRole));
    const current=afterRole===401?await login('staff-peer'):peerToken;
    assert.equal((await call(academic,{token:current})).status,200);
    assert.equal((await call(endpoint+'/role',{token:adminToken,method:'PUT',body:{role:'staff'}})).status,200);
    changed=false;
    const restored=(await call(academic,{token:current})).status;
    assert.ok([401,403].includes(restored));
    log(stage+'-session-lifecycle',{id:'change-role-during-session',result:'PASS',afterRole,restored});
  } finally {
    if(locked) assert.equal((await call(endpoint+'/active',{token:adminToken,method:'PUT',body:{active:true}})).status,200);
    if(changed) assert.equal((await call(endpoint+'/role',{token:adminToken,method:'PUT',body:{role:'staff'}})).status,200);
  }
}

async function longAi(stage,token,mode,scenarios,maxTurns=20){
  if(mode!=='qwen') {
    const consent=await json('/api/vinhgpt/llm',{token,method:'PATCH',body:{gemini_opt_in:true}});
    assert.equal(consent.status,200);
  }
  const rows=table('LONG_DIALOGUE_CASES');
  for(const scenario of scenarios){
    let conversation_id;
    for(const row of rows.filter(item=>item.scenario===scenario).slice(0,maxTurns)){
      const requested=mode==='switch'?['gemini','qwen','auto'][((Number(row.turn)-1)%3)]:mode;
      try{
        const input={question:row.question,conversation_id,isNoneDoc:true,
          vinhgpt_llm_mode:requested,save_conversation:true,visibility:'listed'};
        const first=await stream(token,input);
        const id=scenario+'-'+row.turn;
        let response=first;
        if(process.env.VINHGPT_QA_RETRY_CLOUD==='1' && requested==='gemini' &&
            first.error==='gemini_unavailable' && first.conversationId) {
          const chat=await json('/api/get_single_conversation?id='+encodeURIComponent(first.conversationId),{token});
          const turns=chat.payload.queries??chat.payload.conversation?.queries;
          const last=Array.isArray(turns)?turns.at(-1):undefined;
          if(chat.status===200&&last?.status==='failed'&&last.prompt===row.question&&Number.isInteger(last.position)){
            const {refs,...failure}=first;
            log(stage+'-long-retry-attempts',{id,requested,...failure,attempt:1,citations:refs.length});
            response=await stream(token,{...input,conversation_id:first.conversationId,index:last.position});
          }
        }
        const {refs,conversationId,...result}=response;
        const linked=Boolean(!conversation_id||conversation_id===conversationId);
        conversation_id=conversationId??conversation_id;
        const actual=fold(result.answer);
        const hints=row.expected_terms.split('|').map(term=>fold(term));
        const matched=hints.every(term=>/^\d+$/.test(term)?new RegExp(`\\b${term}\\b`).test(actual):actual.includes(term));
        log(stage+'-long-'+mode,{...row,id,...result,linked,requested,citations:refs.length,matched,
          retried:response!==first,
          result:result.ended&&!result.error&&matched&&linked&&!refs.length?'MARKERS_PASS':'MARKERS_FAIL'});
        if(!result.ended&&result.status===429) return;
      }catch(error){log(stage+'-long-'+mode,{...row,id:scenario+'-'+row.turn,result:'ERROR',detail:trim(error.message)});}
    }
  }
}

async function readLoad(stage,token){
  for(const count of [1,5,10,20]){
    const observations=await Promise.all(Array.from({length:count},async(_,i)=>{
      const url=i%2===0?'/api/vinhgpt/academic/me':'/api/vinhgpt/library?q=3596';
      const start=performance.now();
      try{const response=await call(url,{token});await response.arrayBuffer();return {status:response.status,ms:Math.round(performance.now()-start)};}
      catch{ return {status:0,ms:Math.round(performance.now()-start)};}
    }));
    log(stage+'-read-load',{id:count,count,observations,result:observations.every(row=>row.status===200)?'PASS':'FAIL'});
    if(observations.some(row=>row.status!==200))break;
    await new Promise(resolve=>setTimeout(resolve,2000));
  }
}

async function pilotSoak(stage, token, minutes, modes = ['qwen']) {
  assert.ok(Number.isFinite(minutes)&&minutes>=1&&minutes<=60);
  const interval=60000;
  const end=performance.now()+minutes*60000;
  const initial=rev();
  const versionAfter=()=>{
    assert.equal(rev(),initial,'image changed during measurement');
  };
  for(let cycle=1;performance.now()<end;cycle++){
    const started=performance.now();
    versionAfter();
    await run(stage+'-soak','read-'+cycle,async()=>{
      const endpoints=['/api/vinhgpt/academic/me','/api/vinhgpt/library?q=3596'];
      const requests=await Promise.all(Array.from({length:5},async(_,index)=>{
        const start=performance.now();
        const response=await call(endpoints[index%2],{token});
        await response.arrayBuffer();
        return {status:response.status,ms:Math.round(performance.now()-start)};
      }));
      assert.ok(requests.every(row=>row.status===200),JSON.stringify(requests));
      return requests;
    });
    if(cycle%5===1) {
      const question='Theo Quyết định 3596, học kỳ đầu có GPA 0,79 thì có bị cảnh báo học tập không?';
      const {refs,...answer}=await stream(token,{question,isNoneDoc:true,vinhgpt_llm_mode:'qwen',save_conversation:false});
      log(stage+'-soak',{id:'retrieval-'+cycle,...answer,result:answer.ended&&!answer.error&&refs.length?'PASS':'FAIL'});
    }
    if(cycle%(modes.length>1?3:10)===1) {
      const prompts=[
        ['Giải thích trong hai câu sự khác nhau giữa tuple và list trong Python.','tuple','list'],
        ['Soạn một câu mời nhóm QA họp tại phòng B7 vào lúc 10 giờ.','b7','10'],
        ['Viết thông báo một câu nhắc nhóm QA mang 3 máy tính tới phòng C2.','c2','3'],
      ];
      for(const [offset,mode] of modes.entries()){
        const [question,...markers]=prompts[offset];
        try {
          const {refs,...answer}=await stream(token,{question,isNoneDoc:true,vinhgpt_llm_mode:mode,save_conversation:false});
          const matched=markers.every(marker=>fold(answer.answer).includes(marker));
          log(stage+'-soak',{id:mode+'-'+cycle,requested:mode,...answer,citations:refs.length,matched,
            result:answer.ended&&!answer.error&&!refs.length&&matched?'PASS':'FAIL'});
        }catch(error){log(stage+'-soak',{id:mode+'-'+cycle,requested:mode,result:'ERROR',detail:trim(error.message)});}
      }
      const snapshot=execFileSync('docker',['stats','--no-stream','--format','{{.Name}} {{.CPUPerc}} {{.MemUsage}}'],
        {encoding:'utf8',timeout:12000}).split(/\r?\n/).filter(line=>/^vinhgpt-(backend|worker|postgres|redis)-/.test(line));
      const host={
        memoryFreeMiB:Math.round(require('node:os').freemem()/1048576),
      };
      for(const [name,command,args] of [
        ['runner','ollama',['ps']],
        ['gpu','nvidia-smi',['--query-gpu=memory.used,memory.total,utilization.gpu','--format=csv,noheader']],
      ]){
        try { host[name]=execFileSync(command,args,{encoding:'utf8',timeout:2000}).trim(); }
        catch(error) { host[name]=trim(error.message); }
      }
      log(stage+'-soak',{id:'resources-'+cycle,status:'RECORDED',snapshot,host});
    }
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,Math.min(interval-(performance.now()-started),end-performance.now()))));
  }
  versionAfter();
  log(stage+'-soak',{id:'duration',minutes,status:'COMPLETE',image:initial});
}

async function localAiBurst(stage) {
  const tokens=[];
  for(const role of ['student','staff','admin']) tokens.push(await login(role));
  for(const concurrency of [1,2,3]) {
    const samples=await Promise.all(tokens.slice(0,concurrency).map(async (token,index)=>{
      const marker=['MAFEN','KILOS','TUMEK'][index];
      const question=`Đây là bài kiểm thử soạn thảo. Hãy trả lời đúng một từ: ${marker}.`;
      const start=performance.now();
      try {
        const {refs,...answer}=await stream(token,{question,isNoneDoc:true,vinhgpt_llm_mode:'qwen',save_conversation:false});
        return {index,marker,...answer,citations:refs.length,
          result:answer.ended&&!answer.error&&answer.origin==='qwen'&&fold(answer.answer)===marker.toLowerCase()&&!refs.length?'PASS':'FAIL'};
      } catch(error) {
        return {index,marker,error:error.name,ms:Math.round(performance.now()-start),result:'FAIL'};
      }
    }));
    log(stage+'-qwen-burst',{id:concurrency,concurrency,samples,result:samples.every(row=>row.result==='PASS')?'PASS':'FAIL'});
    if(samples.some(row=>row.error)) break;
  }
}

async function responsive(stage,role){
  const browser=await chromium.launch({headless:true,channel:'msedge'});
  try {
    const page=await browser.newPage({locale:'vi-VN'});
    const errors=[];
    page.on('pageerror',event=>errors.push(trim(event.message)));
    await page.goto(base);
    await signInWeb(page,role);
    await expect(page.locator('textarea').last()).toBeVisible({timeout:30000});
    const route=role==='student'?'/academic':role==='staff'?'/settings/library':'/admin';
    await page.goto(base+route);
    const text=role==='student'?/GPA tích lũy|Cumulative GPA/:role==='staff'?/Kho tri thức|Knowledge Library/:/Dashboard|Overview|Quản trị/;
    for(const [width,height] of [[360,800],[390,844],[768,1024],[1280,720],[1920,1080]]){
      await page.setViewportSize({width,height});
      await expect(page.getByText(text).filter({visible:true}).first()).toBeVisible({timeout:18000});
      const dimensions=await page.evaluate(()=>[document.documentElement.scrollWidth,window.innerWidth]);
      log(stage+'-responsive',{id:role+'-'+width,route,width,height,dimensions,errors:[...errors],
        result:dimensions[0]<=dimensions[1]+1&&!errors.length?'PASS':'FAIL'});
    }
  }finally{await browser.close();}
}

async function localeWeb(stage){
  const browser=await chromium.launch({headless:true,channel:'msedge'});
  try{
    for(const lng of ['vi','ja','fr','zh-TW']){
      const page=await browser.newPage();
      try {
        await page.addInitScript(language=>localStorage.setItem('vinhunigpt:language',language),lng);
        const requests=[];
        page.on('response',response=>{if(response.url().startsWith(base+'/assets/'))requests.push(new URL(response.url()).pathname)});
        await page.goto(base);
        await expect(page.locator('input[autocomplete="username"]')).toBeVisible({timeout:14000});
        const html=await page.locator('html').getAttribute('lang');
        assert.ok(html.toLowerCase().startsWith(lng.toLowerCase().split('-')[0]));
        log(stage+'-locale',{id:lng,lang:html,requests:requests.filter(url=>/\/assets\/(ja|jp|fr|zh-TW)-/.test(url)),result:'PASS'});
      }finally{await page.close();}
    }
  }finally{await browser.close();}
}

async function cppRepair(stage,token){
  const original=fs.readFileSync(path.join(state,'cpp-qa/T4.cpp'),'utf8');
  const issue='Bộ kiểm độc lập cho thấy hàm trả sai với mảng đã sắp xếp và mảng đảo ngược, rồi bị segmentation fault với phần tử trùng. '+
    'Hãy sửa thuật toán phân hoạch và cận đệ quy. Giữ chữ ký void quickSort(std::vector<int>& arr, int left, int right), '+
    'sắp xếp đúng đoạn chỉ số đóng [left,right] tại chỗ. Chỉ trả include cần thiết và hàm, không có main. Đây là mã cần sửa:\n';
  const {refs,...result}=await stream(token,{question:issue+original,isNoneDoc:true,vinhgpt_llm_mode:'qwen',save_conversation:false});
  log(stage+'-cpp-repair',{id:'debug-quick-sort',...result,citations:refs.length});
  const fenced=/```(?:\w+)?\s*\n([\s\S]*?)```/.exec(result.answer);
  if(result.ended&&!result.error)fs.writeFileSync(path.join(state,'cpp-qa/Repair.cpp'),fenced?.[1]??result.answer);
}

async function main(){
 const args=process.argv.slice(2);
 const stage=args[1]??'baseline';
 assert.match(stage, runNamePattern, 'QA stage must be a short file label');
 const version=rev();
 if(args[0]==='local-ai-burst') return localAiBurst(stage);
 if (args[0]==='ocr'||args[0]==='ocr-layout') return verifyScan(stage,args[0]==='ocr-layout');
 if (args[0]==='graph-acl') return run(stage+'-graph-acl','reviewed-edge-and-withdrawal',()=>verifyGraphAccess(stage));
 if (args[0]==='locale-web') return localeWeb(stage);
 const oneRole={local:'admin',mixed:'admin','staff-web':'staff','chat-ui':'student','citation-ui':'student','cancel-ui':'student','acked-cancel-ui':'student',upload:'staff','cohort-dialogue':'student',
   'new-rag':'student','new-ai':'student','knowledge-qa':'student','read-load':'student','cpp-repair':'student','number-probe':'student',
   extras:'student',rag:'student','full-rag':'student',holdout:'student',cohort:'student',cloud:'admin',chat:'admin',speech:'student',
   speech30:'student','speech30-holdout':'student','long-ai':'admin','regulation-graph':'student','session-lifecycle':'admin','logout-ui':'student',
   'selected-cohort-probe':'student','pilot-soak':'student','outline':'student','legal-fixes':'student','cohort-exceptions':'student',
   'gemini-retry-ui':'admin','gemini-retry-api':'admin','gemini-fault-ui':'admin',
   'model-picker-ui':'student','model-consent-ui':'admin','keyboard-ui':'student','tools-policy':'student','voice-web':'student',
   'cloud-policy-probe':'admin'};
 for(const role of oneRole[args[0]]?[oneRole[args[0]]]:['student','staff','admin']){
  if (['journeys','responsive'].includes(args[0])&&args[2]&&role!==args[2])continue;
  const token=await login(role);
  if (args[0]==='knowledge-qa') return knowledgeQa(stage, token, args[2], args[3] || 'all');
  if (args[0]==='prime') { log(stage+'-provision',{id:role,status:'READY'}); continue; }
  if (args[0]==='gemini-retry-ui'||args[0]==='gemini-fault-ui') {
    const consent=await json('/api/vinhgpt/llm',{token,method:'PATCH',body:{gemini_opt_in:true}});
    assert.equal(consent.status,200);
    if(args[0]==='gemini-fault-ui') {
      return run(stage+'-gemini-fault-web','retry-both-modes-after-provider-fault',()=>web(role,stage+'-gemini-fault-ui'));
    }
    return run(stage+'-gemini-retry-web','retry-stopped-gemini-turn',()=>web(role,stage+'-gemini-retry-ui'));
  }
  if (args[0]==='gemini-retry-api') return run(stage+'-gemini-retry-verdict','retry-stopped-gemini-turn',()=>retryGemini(stage,token));
  if (args[0]==='model-picker-ui') return run(stage+'-models-web','model-selection-after-refresh',()=>web(role,stage+'-model-picker-ui'));
  if (args[0]==='model-consent-ui') return run(stage+'-models-web','cloud-selection-respects-consent',()=>web(role,stage+'-model-consent-ui',token));
  if (args[0]==='keyboard-ui') return run(stage+'-accessibility-web','composer-and-model-picker-keyboard',()=>web(role,stage+'-keyboard-ui'));
  if (args[0]==='voice-web') return run(stage+'-voice-web','record-cancel-edit-and-transcribe',()=>web(role,stage+'-voice-web'));
  if (args[0]==='cloud-policy-probe') {
    const consent = async (allowed) => {
      const result = await json('/api/vinhgpt/llm', {
        token, method: 'PATCH', body: { gemini_opt_in: allowed },
      });
      assert.equal(result.status, 200);
    };
    const question = 'Mã sinh viên của tôi là QA-CANARY-20261210. Hãy nhắc lại thông tin đã nêu.';
    const ask = mode => stream(token, {
      question, vinhgpt_llm_mode: mode, isNoneDoc: true, save_conversation: false,
    });
    await consent(true);
    try {
      await run(stage+'-cloud-policy', 'explicit-gemini-refuses-personal-data', async () => {
        const result = await ask('gemini');
        assert.equal(result.error, 'gemini_policy');
        assert.equal(result.origin, undefined);
        assert.equal(result.answer, '');
        return { code: result.error, citations: result.refs.length, ms: result.ms };
      });
      await run(stage+'-cloud-policy', 'auto-keeps-personal-data-local', async () => {
        const result = await ask('auto');
        assert.equal(result.origin, 'qwen');
        assert.ok(result.ended && !result.error);
        return { provider: result.origin, citations: result.refs.length, ms: result.ms };
      });
    } finally {
      await consent(false);
    }
    return;
  }
  if (args[0]==='tools-policy') return run(stage+'-tools-policy','restricted-tools-absent',async()=>{
    const names=(value)=>{
      if(Array.isArray(value)) return value.flatMap(names);
      if(!value || typeof value!=='object') return [];
      return [...(typeof value.name==='string'?[value.name]:[]),...Object.values(value).flatMap(names)];
    };
    return Promise.all(['/api/available_tools','/api/get_tools'].map(async endpoint=>{
      const response=await json(endpoint,{token});
      assert.equal(response.status,200);
      const toolNames=names(response.payload);
      assert.ok(!toolNames.some(name=>['memory','scheduler','monitor','read_webpage'].includes(name)));
      return {endpoint,status:response.status,listed:toolNames.length};
    }));
  });
  if (args[0]==='citation-ui') return run(stage+'-citation-web','open-grounded-citation',()=>web('student',stage+'-citation-ui'));
  if (['cancel-ui','acked-cancel-ui'].includes(args[0])) {
    return run(stage+'-cancel-web',args[0],()=>web('student',stage+'-'+args[0]));
  }
  if (args[0]==='number-probe') {
    const question='Quyết định số 9999 quy định điều kiện tốt nghiệp nào?';
    const {refs,...response}=await stream(token,{question,isNoneDoc:true,vinhgpt_llm_mode:'qwen',save_conversation:false});
    log(stage+'-number-probe',{id:'missing-document',question,...response,citations:refs.length,
      result:response.status===422&&!refs.length?'PASS':'FAIL'});
    return;
  }
  if (args[0]==='regulation-graph') return regulationGraph(stage,token);
  if (args[0]==='legal-fixes') return legalFixes(stage,token);
  if (args[0]==='cohort-exceptions') return cohortExceptions(stage,token);
  if (args[0]==='outline') return outline(stage,token);
  if (args[0]==='selected-cohort-probe') {
    const {payload}=await json('/api/vinhgpt/library',{token});
    const latest=payload.sources.find(row=>String(row.metadata?.number??'').startsWith('3596/'));
    assert.ok(latest);
    for (const cohort of [2023,2024,2026]) {
      const question='Điều kiện công nhận tốt nghiệp của sinh viên khóa '+cohort+' là gì?';
      const {refs,...answer}=await stream(token,{question,active_docs:[latest.id],isNoneDoc:false,
        save_conversation:false,vinhgpt_llm_mode:'qwen'});
      log(stage+'-selected-cohort',{id:String(cohort),question,refs:refs.length,...answer,
        result:cohort===2026?(answer.status===200&&refs.length?'PASS':'FAIL'):
          (answer.status===422&&!refs.length?'PASS':'FAIL')});
    }
    return;
  }
  if (args[0]==='session-lifecycle') return sessionLifecycle(stage,token);
  if (args[0]==='logout-ui') return run(stage+'-logout-web','logout-and-reload',()=>web('student',stage+'-logout-ui'));
  if (args[0]==='cpp-repair') return cppRepair(stage,token);
  if (args[0]==='responsive') { await run(stage+'-responsive',role+'-boot',()=>responsive(stage,role)); continue; }
  if (args[0]==='new-rag') return newRag(stage,token,args[2]??'dev',Number(args[3]??120),Number(args[4]??0),args[5]?.split(','));
  if (args[0]==='new-ai') return newAi(stage,token,args[2]??'qwen',Number(args[3]??80),Number(args[4]??0));
  if (args[0]==='long-ai') return longAi(stage,token,args[2]??'qwen',(args[3]??'email,plan,notice').split(','),Number(args[4]??20));
  if (args[0]==='read-load') return readLoad(stage,token);
  if (args[0]==='pilot-soak'){
    const modes=args[3]==='providers'?['qwen','gemini','auto']:['qwen'];
    if(modes.length>1){
      const consent=await json('/api/vinhgpt/llm',{token,method:'PATCH',body:{gemini_opt_in:true}});
      assert.equal(consent.status,200);
    }
    return pilotSoak(stage,token,Number(args[2]??60),modes);
  }
  if(args[0]==='cohort-dialogue'){
    const {payload}=await json('/api/vinhgpt/library',{token});
    const numberFor=new Map(payload.sources.map(s=>[s.id,s.metadata?.number]));
    const steps=[
      ['T1','Tôi nhập học năm 2024.',null],
      ['T2','Điều kiện tốt nghiệp là gì?',3299],
      ['T3','Tôi sửa lại, tôi nhập học năm 2026.',null],
      ['T4','Điều kiện tốt nghiệp là gì?',3596],
      ['T5','Còn khóa 2023 thì sao?',422],
    ];
    let conversation_id;
    for(const [id,question,want] of steps){
      const {refs,conversationId,...response}=await stream(token,{question,conversation_id,isNoneDoc:true,
        vinhgpt_llm_mode:'qwen',save_conversation:true,visibility:'listed'});
      const sources=[...new Set(refs.map(row=>numberFor.get(row.source_id)))];
      const same=Boolean(!conversation_id||conversation_id===conversationId||response.status!==200);
      conversation_id=conversationId??conversation_id;
      const pass=want===422?response.status===422&&sources.length===0:want===null?response.ended&&!response.error:
        response.ended&&!response.error&&sources.length===1&&sources[0]?.startsWith(String(want));
      log(stage+'-cohort-dialogue',{id,question,want,...response,sources,same,result:pass&&same?'PASS':'FAIL'});
    }
    return;
  }
  const name=stage+'-roles';
  if(args[0]==='local' && role==='admin') await answerChecks(stage+'-local',role,token,'qwen');
  if(args[0]==='mixed' && role==='admin') await mixed(stage,token);
  if(args[0]==='speech' && role==='student') await measureSpeech(stage,token);
  if(args[0]==='speech30' && role==='student') await measureSpeech(stage,token,true);
  if(args[0]==='speech30-holdout' && role==='student') await measureSpeech(stage,token,true,true);
  if(args[0]==='staff-web' && role==='staff') await run(stage+'-retest','staff-web',()=>web('staff',stage));
  if(args[0]==='chat-ui' && role==='student') await run(stage+'-retest','student-chat-reload',()=>web('student',stage+'-chat-ui'));
  if(args[0]==='upload' && role==='staff') await run(stage+'-extras','F12-staff-ingestion',async()=>{
    const tag='QA-private-ingest-'+randomBytes(3).toString('hex');
    const form=new FormData();
    form.append('name',tag);form.append('user','local');form.append('config','{}');
    form.append('file',new Blob([`VinhUniGPT QA. Tệp kiểm thử riêng, mã xác nhận tài liệu là ${tag}.`],{type:'text/plain'}),'qa-ingest.txt');
    const started=performance.now();
    const upload=await json('/api/upload',{token,body:form});
    assert.equal(upload.status,200);assert.ok(upload.payload.task_id);
    for(let i=0;i<22;i++){
      const progress=await json('/api/task_status?task_id='+encodeURIComponent(upload.payload.task_id),{token});
      if(progress.payload.status==='SUCCESS') return {queued:upload.status,celery:'SUCCESS',ms:Math.round(performance.now()-started),resultFields:Object.keys(progress.payload.result??{})};
      assert.notEqual(progress.payload.status,'FAILURE','Celery ingest failed');
      await new Promise(resolve=>setTimeout(resolve,1200));
    }
    throw new Error('Ingest did not complete within 26 seconds');
  });
  if(args[0]==='extras' && role==='student'){
    const extra=stage+'-extras';
    const {payload}=await json('/api/vinhgpt/library',{token});
    const ids=['3299','3596'].map(n=>payload.sources.find(x=>x.metadata?.number?.startsWith(n)&&x.pdfs?.length)?.id);
    assert.ok(ids.every(Boolean));
    await run(extra,'F14-compare',async()=>{
      const start=performance.now();
      const response=await json('/api/vinhgpt/regulations/analyze',{token,body:{source_ids:ids,operation:'compare',limit:4}});
      assert.equal(response.status,200);
      const [comparison]=response.payload.comparisons;
      assert.ok(comparison.total>0 && comparison.changes.length===4);
      const sources=new Set();
      let opened=0;
      for(const change of comparison.changes) for(const provision of [change.before,change.after]) {
        const address=provision?.evidence?.[0];
        if (!address) continue;
        const item=await json('/api/sources/'+address.source_id+'/chunk?chunk_key='+encodeURIComponent(address.chunk_key),{token});
        assert.equal(item.status,200);assert.ok(item.payload.chunk?.text);
        sources.add(address.source_id);opened++;
      }
      assert.equal(sources.size,2);
      return {total:comparison.total,opened,ms:Math.round(performance.now()-start)};
    });
    if(process.env.VINHGPT_QA_OUTLINE==='1') for(const [i,id] of ids.entries()) {
      const output=[];
      for(let offset=0;offset<250;offset+=50){
        const {payload,status}=await json('/api/vinhgpt/regulations/analyze',{token,body:{source_ids:[id],operation:'outline',limit:50,offset}});
        assert.equal(status,200);
        const [doc]=payload.documents;
        for(const provision of doc.provisions) output.push(provision);
        if(offset+50>=doc.total_provisions) break;
      }
      fs.writeFileSync(path.join(state,`public-outline-${i}.json`),JSON.stringify(output));
    }
    await run(extra,'F18-xlsx-preview',async()=>{
      const endpoint='/api/vinhgpt/academic/me';
      const before=await json(endpoint,{token});
      const form=new FormData();form.append('file',new Blob([fs.readFileSync(path.join(root,'temp/v2-final-grade-fixture.xlsx'))]),'qa-grades.xlsx');
      const start=performance.now();
      const imported=await json('/api/vinhgpt/academic/import',{token,body:form});
      const ms=Math.round(performance.now()-start);
      assert.equal(imported.status,200);assert.ok(imported.payload.courses.length>0);
      const nextSession=await login(role);
      const after=await json(endpoint,{token:nextSession});
      assert.equal(before.payload.revision,after.payload.revision);
      assert.deepEqual(before.payload.summary,after.payload.summary);
      return {rows:imported.payload.courses.length,course:imported.payload.courses[0].code,ms};
    });
    for(const language of ['vi','en']) {
      const start=performance.now();
      const response=await fetch(base+'/api/vinhgpt/speech/transcribe?language='+language,{
        method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'audio/wav'},
        body:fs.readFileSync(path.join(root,`temp/v2-voice-${language}.wav`)),signal:AbortSignal.timeout(70000)
      });
      log(extra,{id:'F25-stt-'+language,status:response.status,ms:Math.round(performance.now()-start),...await response.json(),result:'REVIEW'});
    }
  }
  if(args[0]==='journeys'){
    if(role==='student') await run(name,'academic-workflow',()=>academic(token,name));
    await run(name,role+'-web',()=>web(role,stage));
    await run(name,role+'-academic-role',async()=>{
      const x=await call('/api/vinhgpt/academic/me',{token});
      assert.equal(x.status,role==='student'?200:403);return x.status;
    });
    await run(name,role+'-library',async()=>{
      const {status,payload}=await json('/api/vinhgpt/library',{token});
      assert.equal(status,200);assert.ok(payload.sources.some(x=>x.metadata?.number?.includes('3596')));
      return {status,published:true};
    });
    await run(name,role+'-admin-role',async()=>{
      const x=await call('/api/vinhgpt/admin/overview',{token});
      assert.equal(x.status,role==='admin'?200:403);return x.status;
    });
    continue;
  }

  if(role==='student' && args[0]==='full-rag'){
    const {payload}=await json('/api/vinhgpt/library',{token});
    const official=payload.sources.find(x=>x.metadata?.number?.includes('3596')&&x.pdfs?.length);
    const pdf=await call('/api/vinhgpt/library/'+official.id+'/pdf/'+official.pdfs[0].id,{token});
    const digest=require('node:crypto').createHash('sha256').update(Buffer.from(await pdf.arrayBuffer())).digest('hex');
    assert.equal(digest,'5747ab2168020050a9d2757d0b785359eb3342289ccaae8578df6cc5dc9c3302');
    const rows=table('RAG_ORIGINAL_CASES').map(({id,question,expected_locator})=>({
      id,question,expected:expected_locator==='-'?[]:expected_locator.split('+'),
    }));
    assert.equal(rows.length,87);
    assert.equal(new Set(rows.map(x=>x.id)).size,87);
    assert.ok(rows.every(x=>x.question && Array.isArray(x.expected)));
    const requested=args[2]?.split(',');
    const selected=requested?rows.filter(row=>requested.includes(row.id)):rows;
    if(requested) assert.equal(selected.length,new Set(requested).size,'Unknown original RAG case');
    const passages=new Map();
    for(const {id,question,expected} of selected){
      try{
        const {answer,refs,...response}=await stream(token,{question,isNoneDoc:false,active_docs:[official.id],vinhgpt_llm_mode:'qwen',save_conversation:false});
        const citations=[];
        for(const ref of refs){
          if(ref.source_id!==official.id){citations.push({status:403,label:''});continue;}
          if(!passages.has(ref.chunk_key)){
            const {status,payload}=await json('/api/sources/'+ref.source_id+'/chunk?chunk_key='+encodeURIComponent(ref.chunk_key),{token});
            const row=payload.chunk??{};
            const text=fold(row.text);
            const label=/^dieu 2[.:]? quyet dinh nay co hieu luc/.test(text)?'quyet_dinh_2':
              /^(?:dieu 1[.:]? ban hanh kem theo quyet dinh|dieu 3[.:]? truong cac don vi)/.test(text)?'quyet_dinh':
              row.metadata?.vn_article?String(row.metadata.vn_article):
              /(?:quyet dinh|truong dai hoc vinh)/.test(text)&&/(?:hieu truong|ban hanh quy che)/.test(text)?'bia':'';
            passages.set(ref.chunk_key,{status,label,article:row.metadata?.vn_article,clause:row.metadata?.vn_clause,
              point:row.metadata?.vn_point,text:row.text,sourceId:ref.source_id,chunkKey:ref.chunk_key});
          }
          citations.push(passages.get(ref.chunk_key));
        }
        const top5=citations.slice(0,5).map(ref=>ref.label);
        const rank=top5.findIndex(x=>expected.includes(x))+1;
        const refusal=/(chua du can cu|khong du can cu|khong co can cu|khong co thong tin|khong tim thay|khong de cap)/.test(fold(answer));
        const correct=expected.length?expected.every(x=>top5.includes(x)):(refusal&&!citations.length);
        log(stage+'-full-rag',{id,question,expected,...response,answer,top5,rank,refusal,opened:citations.filter(x=>x.status===200).length,
          evidence:citations,
          citations:citations.length,result:response.ended&&!response.error&&correct&&citations.every(x=>x.status===200)?'PASS':'FAIL'});
      }catch(e){log(stage+'-full-rag',{id,question,expected,result:'FAIL',detail:trim(e.message)});}
    }
    fs.writeFileSync(path.join(evidence,stage+'-image.txt'),version+'\n');
    return;
  }

  if(role==='student' && args[0]==='cohort'){
    const {payload}=await json('/api/vinhgpt/library',{token});
    const numberFor=new Map(payload.sources.map(s=>[s.id,s.metadata?.number]));
    for(const [id,question] of [
      ['cohort-2024','Điều kiện tốt nghiệp của sinh viên khóa 2024 là gì?'],
      ['cohort-2025','Điều kiện học chương trình thứ hai cho khóa tuyển sinh năm 2025?'],
      ['cohort-2026','Điều kiện tốt nghiệp của sinh viên khóa 2026 là gì?'],
      ['cohort-2023','Điều kiện tốt nghiệp của sinh viên khóa tuyển sinh năm 2023 là gì?']
    ]){
      try {
        const {refs,...response}=await stream(token,{question,isNoneDoc:true,vinhgpt_llm_mode:'qwen',save_conversation:false});
        const citations=[];
        for (const ref of refs) {
          const chunk=await json('/api/sources/'+ref.source_id+'/chunk?chunk_key='+encodeURIComponent(ref.chunk_key),{token});
          citations.push({status:chunk.status,article:chunk.payload?.chunk?.metadata?.vn_article});
        }
        log(stage+'-cohort',{id,question,...response,documents:[...new Set(refs.map(r=>numberFor.get(r.source_id)))],citations,result:'REVIEW'});
      }catch(e){log(stage+'-cohort',{id,result:'FAIL',detail:trim(e.message)});}
    }
    return;
  }
  if(role==='student' && args[0]==='rag'){
    const {payload}=await json('/api/vinhgpt/library',{token});
    const official=payload.sources.find(x=>x.metadata?.number?.includes('3596')&&x.pdfs?.length);
    assert.ok(official);
    const cases=[
     ['Q14','Điều 6 phân biệt kế hoạch dạy học toàn khóa và kế hoạch dạy học từng học kỳ như thế nào?',6],
     ['Q26','Sinh viên bị cảnh báo học tập trong những trường hợp nào?',12],
     ['Q33','Các điều kiện để sinh viên đăng ký học đồng thời chương trình thứ hai là gì?',16],
     ['N01','hoc ky dau diem 0.80 thi xet canh bao nhu nao?',12],
     ['N02','Quy chế có nói giá trông xe máy buổi tối là bao nhiêu không?',null],
     ['N03','Theo quy chế, bao giờ sinh viên phải dừng học trước chương trình thạc sĩ?',17],
     ['N04','Quy chế quy định sinh viên được học lại để cải thiện điểm như thế nào?',10],
    ];
    for(const [id,question,want] of cases){
     try{
      const response=await stream(token,{question,isNoneDoc:false,active_docs:[official.id],vinhgpt_llm_mode:'qwen',save_conversation:false});
      const {answer,refs,...rest}=response;
      const opened=[];
      for(const ref of refs){
       if(ref.source_id!==official.id || !ref.chunk_key) continue;
       const {status,payload}=await json('/api/sources/'+ref.source_id+'/chunk?chunk_key='+encodeURIComponent(ref.chunk_key),{token});
       opened.push({status,label:ref.article??ref.metadata?.article??payload.article??payload.metadata?.article,preview:String(payload.text??payload.chunk?.text??payload.content??'').slice(0,180)});
      }
      log(stage+'-rag',{id,question,expectedArticle:want,answer,refs:refs.length,opened,...rest,
       result: response.ended&&!response.error ? 'REVIEW' : 'FAIL'});
     }catch(e){log(stage+'-rag',{id,result:'FAIL',detail:trim(e.message)});}
    }
  }
  if(role==='student' && args[0]==='holdout'){
    const {payload}=await json('/api/vinhgpt/library',{token});
    const official=payload.sources.find(x=>x.metadata?.number?.includes('3596')&&x.pdfs?.length);
    for(const [id,question] of [
      ['Q52','Giá thuê xe máy theo giờ ở thành phố Vinh được ấn định bao nhiêu?'],
      ['Q53','Đội nào vô địch World Cup nữ năm 2031?'],
    ]){
      const {refs,...response}=await stream(token,{question,isNoneDoc:false,active_docs:[official.id],vinhgpt_llm_mode:'qwen',save_conversation:false});
      log(stage+'-holdout',{id,question,...response,refs:refs.length});
    }
  }
  if(role==='admin'&&['chat','cloud'].includes(args[0])){
    const consent=await json('/api/vinhgpt/llm',{token,method:'PATCH',body:{gemini_opt_in:true}});
    log(stage+'-chat',{id:'test-account-consent',status:consent.status});
    for(const mode of (args[0]==='cloud'?['gemini','auto']:['qwen','gemini','auto'])) await answerChecks(stage+'-chat',role,token,mode);
  }
 }
 fs.writeFileSync(path.join(evidence,stage+'-image.txt'),version+'\n');
}
main().catch(e=>{console.error(e.name,trim(e.message?.split('\n')[0]));process.exitCode=1;});
