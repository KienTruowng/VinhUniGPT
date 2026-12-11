const uuid = '[\\da-fA-F-]{36}';
const localAccount = `vinh-local(?:%3[aA]|:)${uuid}`;
const routes = [
  ['POST', /^\/stream$/],
  ['POST', /^\/api\/auth\/local\/(?:login|logout|password)$/],
  ['GET', /^\/api\/(?:user\/me|events|get_conversations|get_single_conversation|search_conversations|get_chunks|task_status|admin\/audit)$/],
  ['GET', /^\/api\/vinhgpt\/(?:llm|library(?:\/proposals)?|admin\/(?:overview|health|llm(?:\/usage)?|users|sources|library\/proposals))$/],
  ['PATCH', /^\/api\/vinhgpt\/llm$/],
  ['GET|PUT', /^\/api\/vinhgpt\/academic\/me$/],
  ['GET|PUT', /^\/api\/user\/preferences$/],
  ['GET|POST', /^\/api\/vinhgpt\/academic\/import$/],
  ['POST', /^\/api\/vinhgpt\/(?:regulations\/analyze|speech\/transcribe)$/],
  ['POST', /^\/api\/vinhgpt\/(?:llm\/access\/request|admin\/(?:llm\/(?:lock|check)|users))$/],
  ['PUT', /^\/api\/vinhgpt\/admin\/llm$/],
  ['PUT', new RegExp(`^/api/vinhgpt/admin/(?:llm/access/${localAccount}|users/${localAccount}(?:/(?:active|password|role))?)$`)],
  ['DELETE', new RegExp(`^/api/vinhgpt/admin/users/${localAccount}/sessions$`)],
  ['GET', new RegExp(`^/api/sources/${uuid}/chunk$`)],
  ['GET', new RegExp(`^/api/vinhgpt/(?:library|admin/library/proposals)/${uuid}/(?:pdf|docx)/[a-f0-9]{32}$`)],
  ['POST', /^\/api\/(?:store_attachment|upload|feedback|update_conversation_name|delete_conversation|delete_all_conversations|sources\/reingest)$/],
  ['POST', new RegExp(`^/api/messages/${uuid}/cancel$`)],
  ['POST|DELETE', new RegExp(`^/api/vinhgpt/library/proposals/${uuid}$`)],
  ['PUT', new RegExp(`^/api/vinhgpt/library/${uuid}/metadata$`)],
  ['PUT', new RegExp(`^/api/vinhgpt/admin/library/(?:proposals/)?${uuid}$`)],
];
export function allowsGatewayRoute(method, path) {
  return routes.some(([methods, allowed]) => methods.split('|').includes(method) && allowed.test(path));
}
