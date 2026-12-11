import { useState } from 'react';
import { View } from 'react-native';
import type { LibraryMetadata } from '../../api/types';
import { useInterfaceText } from '../../auth/session';
import { Button, Field, Label, styles } from '../../ui/primitives';

const fields = {
  title: ['Tiêu đề', 'Title', 250], number: ['Số hiệu văn bản', 'Reference number', 100],
  document_type: ['Loại văn bản', 'Document type', 100], issuer: ['Cơ quan ban hành', 'Issuing authority', 200],
  issued_on: ['Ngày ban hành (YYYY-MM-DD)', 'Issue date (YYYY-MM-DD)', 10], signed_on: ['Ngày ký (YYYY-MM-DD)', 'Signing date (YYYY-MM-DD)', 10],
  effective_on: ['Ngày hiệu lực (YYYY-MM-DD)', 'Effective date (YYYY-MM-DD)', 10], description: ['Mô tả', 'Description', 2000],
} as const;
const categories = {
  training: ['Đào tạo', 'Academic programs'], student_affairs: ['Công tác sinh viên', 'Student affairs'],
  tuition_scholarships: ['Học phí và học bổng', 'Tuition and scholarships'], assessment: ['Khảo thí', 'Assessment'],
  graduation: ['Tốt nghiệp', 'Graduation'], faculty: ['Giảng viên', 'Faculty'], administrative: ['Hành chính', 'Administration'],
  internal: ['Nội bộ', 'Internal'], other: ['Khác', 'Other'],
} as const;
const states = { in_force: ['Có hiệu lực', 'In force'], expired: ['Hết hiệu lực', 'Expired'], upcoming: ['Sắp có hiệu lực', 'Upcoming'] } as const;

export function MetadataForm({ initial, busy, submit, onSubmit }: {
  initial: LibraryMetadata; busy: boolean; submit: string; onSubmit: (metadata: LibraryMetadata) => void;
}) {
  const [data, setData] = useState(initial);
  const t = useInterfaceText();
  const [pages, setPages] = useState(initial.pages?.toString() ?? '');
  const [keywords, setKeywords] = useState(initial.keywords?.join(', ') ?? '');
  const validPages = !pages.trim() || (/^[0-9]+$/.test(pages.trim()) && Number(pages) >= 1 && Number(pages) <= 100000);
  return <View style={styles.field}>
    {(Object.keys(fields) as (keyof typeof fields)[]).map(key => <Field key={key} label={t(fields[key][0], fields[key][1])}
      value={data[key] ?? ''} onChangeText={value => setData(current => ({ ...current, [key]: value }))}
      editable={!busy} multiline={key === 'description'} maxLength={fields[key][2]} />)}
    <Label quiet>{t('Danh mục', 'Category')}</Label>
    <View style={styles.row}>
      {Object.entries(categories).map(([value, label]) => <Button key={value} title={t(label[0], label[1])}
        selected={data.category === value} disabled={busy}
        onPress={() => setData(current => ({ ...current, category: current.category === value ? undefined : value }))} />)}
    </View>
    <Label quiet>{t('Trạng thái hiệu lực', 'Effective status')}</Label>
    <View style={styles.row}>
      {Object.entries(states).map(([value, label]) => <Button key={value} title={t(label[0], label[1])}
        selected={data.effective_state === value} disabled={busy}
        onPress={() => setData(current => ({ ...current, effective_state: current.effective_state === value ? undefined : value }))} />)}
    </View>
    <Field label={t('Số trang', 'Number of pages')} value={pages} onChangeText={setPages} editable={!busy} keyboardType="number-pad" maxLength={6} />
    {!validPages ? <Label role="alert">{t('Số trang phải nằm trong khoảng 1–100.000.', 'The document must have between 1 and 100,000 pages.')}</Label> : null}
    <Field label={t('Từ khóa (cách nhau bằng dấu phẩy)', 'Keywords (comma-separated)')} value={keywords} onChangeText={setKeywords} editable={!busy} maxLength={1620} />
    <Button title={submit} primary disabled={busy || !validPages} onPress={() => onSubmit({
      ...data, pages: pages.trim() ? Number(pages) : undefined,
      keywords: keywords.split(',').map(word => word.trim()).filter(Boolean),
    })} />
  </View>;
}
