import { randomUUID } from 'expo-crypto';
import { getDocumentAsync } from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { ApiError, messageOf } from '../../src/api/client';
import { useInterfaceText, useSession } from '../../src/auth/session';
import { useResource } from '../../src/hooks/useResource';
import { Button, Card, Field, Heading, Label, Screen, State, styles } from '../../src/ui/primitives';
import { useTheme } from '../../src/ui/theme';

const path = '/api/vinhgpt/academic/me';
const importPath = '/api/vinhgpt/academic/import';
const profileFields = {
  cohort: ['Khóa tuyển sinh', 'Admission cohort'], major: ['Ngành', 'Major'], program: ['Chương trình', 'Program'],
  required_credits: ['Tín chỉ yêu cầu', 'Required credits'], current_year: ['Năm học', 'Academic year'],
  term: ['Học kỳ', 'Term'], target_gpa: ['GPA mục tiêu', 'Target GPA'], study_year: ['Trình độ năm học', 'Year standing'],
  registered_credits: ['Tín chỉ đăng ký', 'Registered credits'], failed_credits: ['Tín chỉ không đạt', 'Failed credits'],
  outstanding_credits: ['Tín chỉ nợ', 'Outstanding credits'], target_term_credits: ['Tín chỉ dự kiến', 'Planned credits'],
  graduation_goal: ['Mục tiêu tốt nghiệp', 'Graduation goal'],
} as const;
const textKeys = ['major', 'program', 'graduation_goal'];
const eligibilityFields = {
  second_program_threshold_met: ['Đạt ngưỡng bảo đảm chất lượng theo năm tuyển sinh chương trình thứ nhất', 'Meets the quality threshold for the first program admission year'],
  second_program_admission_met: ['Đáp ứng điều kiện trúng tuyển theo năm tuyển sinh chương trình thứ nhất', 'Meets the entry requirements for the first program admission year'],
} as const;
const eligibilityKeys = Object.keys(eligibilityFields) as (keyof typeof eligibilityFields)[];
const courseFields = { code: ['Mã học phần', 'Course code'], name: ['Tên học phần', 'Course name'], credits: ['Tín chỉ', 'Credits'],
  year: ['Năm', 'Year'], term: ['Học kỳ', 'Term'], score: ['Điểm hệ 10', 'Score out of 10'], grade: ['Điểm chữ', 'Letter grade'] } as const;
type Course = { code: string; name: string; credits: number; term: number; year: number; grade: string | null;
  score: string | null; required: boolean; status: 'completed' | 'planned' };
type RecordData = Partial<Record<keyof typeof profileFields, string | number | null>> &
  Partial<Record<keyof typeof eligibilityFields, boolean | null>> &
  { courses: Course[]; ledger_complete: boolean; first_term: boolean | null };
type Result = { revision: number; record: RecordData; summary: {
  gpa: string | null; term_gpa: string | null; projected_gpa: string | null; target_average: string | null;
  earned_credits: number; remaining_credits: number | null; rule_applies: boolean;
  source: { url: string; document: string }; warnings: { rule: string; threshold: string; value: string; status: string; reference: string }[];
  graduation: { credits: boolean | null; required_courses: boolean | null; reference: string } | null;
  second_program: { progress: boolean | null; year: boolean | null; branch_a: boolean | null;
    branch_b: boolean | null; reference: string } | null;
} };
const warningLabels: Record<string, readonly [string, string]> = {
  failed_credit_share: ['Tỷ lệ tín chỉ không đạt', 'Failed credit ratio'], outstanding_credits: ['Tín chỉ nợ', 'Outstanding credits'],
  term_gpa: ['GPA học kỳ', 'Term GPA'], cumulative_gpa: ['GPA tích lũy', 'Cumulative GPA'],
  clear: ['Không chạm ngưỡng', 'Below warning threshold'], triggered: ['Chạm ngưỡng', 'Warning threshold reached'],
  missing: ['Thiếu dữ liệu', 'Missing data'],
};

export default function Academic() {
  const { profile, epoch } = useSession();
  if (profile?.university_role !== 'student') return null;
  return <StudentPlanner key={`${profile.user_id}:${epoch}`} />;
}

function StudentPlanner() {
  const t = useInterfaceText();
  const resource = useResource<Result>(path);
  return resource.data ? <AcademicEditor key={resource.data.revision}
    initial={resource.data} reload={resource.reload} /> : <Screen refresh={resource.reload} refreshing={resource.busy} underHeader>
    <Heading subtitle={t('Dữ liệu tự nhập để lập kế hoạch', 'Enter your own data for planning')}>{t('Kế hoạch học tập', 'Study plan')}</Heading>
    <State busy={resource.busy} error={resource.error} retry={resource.reload} />
  </Screen>;
}

function AcademicEditor({ initial, reload }: { initial: Result; reload: () => void }) {
  const { api } = useSession();
  const t = useInterfaceText();
  const checkStatus = (value: boolean | null) => value === null ? t('Chưa xác định', 'Unknown') : value ? t('Đạt', 'Met') : t('Chưa đạt', 'Unmet');
  const warningLabel = (key: string) => warningLabels[key] ? t(...warningLabels[key]) : key;
  const { colors } = useTheme();
  const [result, setResult] = useState(initial);
  const [draft, setDraft] = useState<RecordData>(initial.record);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<Course[]>([]);
  const { graduation, second_program: secondProgram } = result.summary;
  const requiredCredits = Number(result.record.required_credits);
  const earnedCredits = result.summary.earned_credits;
  const progress = requiredCredits > 0 ? Math.min(100, Math.round(100 * earnedCredits / requiredCredits)) : null;
  const existingCourses = new Set(draft.courses.map(({ code, status }) => `${code.trim().toLowerCase()}:${status}`));
  const cannotAppend = draft.courses.length + preview.length > 250 ||
    preview.some(({ code, status }) => existingCourses.has(`${code.toLowerCase()}:${status}`));

  async function save() {
    if (saving || importing || preview.length) return;
    setSaving(true);
    setError(undefined);
    try {
      const updated = await api.json<Result>(path, { method: 'PUT', body: { revision: result.revision, record: draft } });
      setResult(updated);
      setDraft(updated.record);
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 409
        ? t('Kế hoạch đã thay đổi trên thiết bị khác. Kéo xuống để tải lại.', 'The plan changed on another device. Pull down to reload.') : messageOf(failure));
    } finally { setSaving(false); }
  }

  async function previewFile() {
    let temporary: File | undefined;
    setError(undefined);
    setImporting(true);
    try {
      const choice = await getDocumentAsync({ type: ['text/csv', 'text/comma-separated-values',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], copyToCacheDirectory: true });
      const asset = choice.assets?.[0];
      if (!asset) return;
      temporary = new File(asset.uri);
      if (!/\.(csv|xlsx)$/i.test(asset.name) || temporary.size >= 256 * 1024) {
        setError(t('Chọn tệp CSV hoặc Excel nhỏ hơn 256 KB.', 'Choose a CSV or Excel file under 256 KB.'));
        return;
      }
      const body = new FormData();
      body.append('file', temporary, asset.name);
      const response = await api.json<{ courses: Course[] }>(importPath, { method: 'POST', body });
      setPreview(response.courses);
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 400
        ? t('Hãy kiểm tra tiêu đề và các dòng trong bảng điểm theo mẫu CSV.', 'Check the headings and rows against the CSV template.') : messageOf(failure));
    } finally {
      try { if (temporary?.exists) temporary.delete(); }
      finally { setImporting(false); }
    }
  }

  async function exportTemplate() {
    const temporary = new File(Paths.cache, `vinhunigpt-grades-${randomUUID()}.csv`);
    setError(undefined);
    setImporting(true);
    try {
      const bytes = await api.bytes(importPath);
      temporary.create();
      temporary.write(bytes);
      await shareAsync(temporary.uri, { dialogTitle: t('Mẫu bảng điểm VinhUniGPT', 'VinhUniGPT transcript template'), mimeType: 'text/csv' });
    } catch (failure) { setError(messageOf(failure)); }
    finally {
      try { if (temporary.exists) temporary.delete(); }
      finally { setImporting(false); }
    }
  }

  return <Screen refresh={reload} underHeader>
    <Heading subtitle={t('Dữ liệu tự nhập để lập kế hoạch', 'Enter your own data for planning')}>{t('Kế hoạch học tập', 'Study plan')}</Heading>
    <State error={error} retry={reload} />
    {result && draft ? <>
      <View style={[local.overview, { backgroundColor: colors.elevated }]}>
        <View style={local.metrics}>
          <View style={styles.flex}><Label quiet>{t('GPA tích lũy', 'Cumulative GPA')}</Label><Label large>{result.summary.gpa ?? '—'}</Label></View>
          <View style={styles.flex}><Label quiet>{t('GPA học kỳ', 'Term GPA')}</Label><Label large>{result.summary.term_gpa ?? '—'}</Label></View>
        </View>
        <Label>{t('GPA dự kiến', 'Projected GPA')} {result.summary.projected_gpa ?? '—'} · {t('Điểm cần đạt', 'Target average')} {result.summary.target_average ?? '—'}</Label>
        <Label>{t('Tín chỉ đã đạt', 'Credits earned')} {earnedCredits} · {t('Còn thiếu', 'Remaining')} {result.summary.remaining_credits ?? '—'}</Label>
        {progress !== null ? <View accessible accessibilityRole="progressbar" accessibilityLabel={t('Tiến độ tín chỉ', 'Credit progress')}
          accessibilityValue={{ min: 0, max: 100, now: progress }} style={[local.track, { backgroundColor: colors.border }]}>
          <View style={[local.track, { width: `${progress}%`, backgroundColor: colors.accent }]} />
        </View> : null}
        <Label quiet>{t('Nhà trường xác nhận kết quả và điều kiện tốt nghiệp chính thức.', 'The university confirms official results and graduation eligibility.')}</Label>
      </View>
      <Card>
        <Label role="header">{t('Chương trình thứ hai', 'Second program')}</Label>
        {eligibilityKeys.map(field => <View key={field}>
          <Label>{t(eligibilityFields[field][0], eligibilityFields[field][1])}</Label>
          <View style={styles.row}>
            {([null, true, false] as const).map(value => <Button key={String(value)}
              title={value === null ? t('Chưa xác định', 'Unknown') : value ? t('Có', 'Yes') : t('Không', 'No')}
              selected={(draft[field] ?? null) === value} onPress={() => setDraft({ ...draft, [field]: value })} />)}
          </View>
        </View>)}
      </Card>
      <Card>
        {Object.entries(profileFields).map(([field, label]) => <Field key={field} label={t(label[0], label[1])}
          value={String(draft[field as keyof typeof profileFields] ?? '')} keyboardType={textKeys.includes(field) ? 'default' : 'decimal-pad'}
          onChangeText={text => setDraft({ ...draft, [field]: textKeys.includes(field) ? text : text.trim() ? text.replace(',', '.') : null })} />)}
        <View style={styles.row}><Button title={t('Đã nhập đủ bảng điểm', 'Transcript is complete')} selected={draft.ledger_complete}
          onPress={() => setDraft({ ...draft, ledger_complete: !draft.ledger_complete })} />
          <Button title={t('Học kỳ đầu', 'First term')} selected={draft.first_term === true} onPress={() => setDraft({ ...draft, first_term: true })} />
          <Button title={t('Học kỳ sau', 'Later term')} selected={draft.first_term === false} onPress={() => setDraft({ ...draft, first_term: false })} /></View>
      </Card>
      <Card>
        <Label role="header">{t('Nhập bảng điểm', 'Import transcript')}</Label>
        <View style={styles.row}>
          <Button title={t('Chọn tệp CSV hoặc Excel', 'Choose CSV or Excel file')} disabled={saving || importing || !!preview.length} onPress={() => void previewFile()} />
          <Button title={t('Tải mẫu CSV', 'Get CSV template')} disabled={importing} onPress={() => void exportTemplate()} />
        </View>
        {preview.length > 0 && <>
          <Label role="header">{t('Xem trước học phần nhập', 'Preview imported courses')}</Label>
          {preview.map(course => <Label key={`${course.code}:${course.status}`}>
            {course.code} · {course.name} · {course.score ?? course.grade ?? '—'}
          </Label>)}
          {cannotAppend && <Label>{t('Học phần trùng hoặc kế hoạch vượt quá 250 học phần.', 'Duplicate courses or more than 250 courses in the plan.')}</Label>}
          <View style={styles.row}>
            <Button title={t('Thêm vào kế hoạch', 'Add to plan')} disabled={cannotAppend} onPress={() => {
              setDraft({ ...draft, courses: [...draft.courses, ...preview] });
              setPreview([]);
            }} />
            <Button title={t('Hủy nhập bảng điểm', 'Cancel transcript import')} onPress={() => setPreview([])} />
          </View>
        </>}
      </Card>
      {draft.courses.map((course, index) => {
        const patch = (change: Partial<Course>) => setDraft({ ...draft, courses: draft.courses.map((entry, i) => i === index ? { ...entry, ...change } : entry) });
        return <Card key={index}>
          <Label role="header">{course.code || t('Học phần', 'Course')}</Label>
          {Object.entries(courseFields).map(([key, name]) => <Field key={key} label={t(name[0], name[1])} value={String(course[key as keyof typeof courseFields] ?? '')}
            onChangeText={text => patch(key === 'score' ? { score: text ? text.replace(',', '.') : null, grade: null }
              : key === 'grade' ? { grade: text.toUpperCase() || null, score: null } : { [key]: text })} />)}
          <View style={styles.row}>
            <Button title={t('Dự kiến', 'Planned')} selected={course.status === 'planned'} onPress={() => patch({ status: course.status === 'planned' ? 'completed' : 'planned' })} />
            <Button title={t('Bắt buộc', 'Required')} selected={course.required} onPress={() => patch({ required: !course.required })} />
            <Button title={t('Xóa', 'Remove')} onPress={() => setDraft({ ...draft, courses: draft.courses.filter((_, position) => index !== position) })} />
          </View>
        </Card>;
      })}
      <View style={styles.row}>
        <Button title={t('Thêm học phần', 'Add course')} disabled={draft.courses.length >= 250} onPress={() => setDraft({ ...draft,
          courses: [...draft.courses, { code: '', name: '', credits: 3, term: Number(draft.term ?? 1),
            year: Number(draft.current_year ?? 2026), grade: null, score: null, required: false, status: 'completed' }] })} />
        <Button title={t('Lưu kế hoạch', 'Save plan')} primary disabled={saving || importing || !!preview.length} onPress={() => void save()} />
      </View>
      <Card><Label role="header">{t('Cảnh báo dự kiến', 'Projected warnings')}</Label>
        {!result.summary.rule_applies && <Label quiet>{t('Chưa có quy tắc đã xác minh cho khóa này.', 'No verified rule is available for this cohort.')}</Label>}
        {result.summary.warnings.map(item => <Label key={item.rule}>
          {warningLabel(item.rule)} · {item.value ?? '—'} / {item.threshold ?? '—'} · {warningLabel(item.status)} · {item.reference}
        </Label>)}
        <Button title={`${t('Mở', 'Open')} ${result.summary.source.document}`} onPress={() => void Linking.openURL(result.summary.source.url)} />
      </Card>
      {graduation && <Card>
        <Label role="header">{t('Tốt nghiệp', 'Graduation')} · {graduation.reference}</Label>
        <Label>{t('Tín chỉ yêu cầu', 'Required credits')} · {checkStatus(graduation.credits)}</Label>
        <Label>{t('Học phần bắt buộc', 'Required courses')} · {checkStatus(graduation.required_courses)}</Label>
        <Label quiet>{t('Các điều kiện chính thức còn lại cần xác minh.', 'Remaining official requirements still need verification.')}</Label>
      </Card>}
      {secondProgram && <Card>
        <Label role="header">{t('Chương trình thứ hai', 'Second program')} · {secondProgram.reference}</Label>
        <Label>{t('Tiến độ 25% khối lượng', '25% of coursework completed')} · {checkStatus(secondProgram.progress)}</Label>
        <Label>{t('Trình độ năm hai', 'Second-year standing')} · {checkStatus(secondProgram.year)}</Label>
        <Label>{t('Nhánh GPA từ 2,5', 'GPA route from 2.5')} · {checkStatus(secondProgram.branch_a)}</Label>
        <Label>{t('Nhánh GPA từ 2,0', 'GPA route from 2.0')} · {checkStatus(secondProgram.branch_b)}</Label>
      </Card>}
    </> : null}
  </Screen>;
}

const local = StyleSheet.create({
  overview: { padding: 16, borderRadius: 20, gap: 8 },
  metrics: { flexDirection: 'row', gap: 14 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
});
