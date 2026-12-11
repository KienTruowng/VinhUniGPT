import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSelector } from 'react-redux';

import apiClient from '@/api/client';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  selectToken,
  selectUniversityRole,
} from '@/preferences/preferenceSlice';

export const academicPath = '/api/vinhgpt/academic/me';
const importPath = '/api/vinhgpt/academic/import';
const profileFields = [
  'cohort',
  'major',
  'program',
  'graduation_goal',
  'study_year',
  'current_year',
  'term',
  'required_credits',
  'registered_credits',
  'failed_credits',
  'outstanding_credits',
  'target_gpa',
  'target_term_credits',
] as const;
const summaryFields = [
  'gpa',
  'term_gpa',
  'projected_gpa',
  'target_average',
  'earned_credits',
  'remaining_credits',
] as const;
const textFields = ['major', 'program', 'graduation_goal'];
const grades = ['A', 'B+', 'B', 'C+', 'C', 'D+', 'D', 'F', 'P', 'I', 'X', 'R'];
const eligibilityFields = [
  'second_program_threshold_met',
  'second_program_admission_met',
] as const;

type Course = {
  code: string;
  name: string;
  credits: number;
  term: number;
  year: number;
  grade: string | null;
  score: string | null;
  required: boolean;
  status: 'completed' | 'planned';
};
type AcademicRecord = Partial<
  Record<(typeof profileFields)[number], string | number | null>
> & {
  ledger_complete: boolean;
  first_term: boolean | null;
  courses: Course[];
} & Partial<Record<(typeof eligibilityFields)[number], boolean | null>>;
type Result = {
  revision: number;
  record: AcademicRecord;
  summary: Record<(typeof summaryFields)[number], string | number | null> & {
    rule_applies: boolean;
    source: { url: string; document: string };
    warnings: {
      rule: string;
      value: string | null;
      threshold: string;
      reference: string;
      status: string;
    }[];
    graduation: {
      credits: boolean | null;
      required_courses: boolean | null;
      official_checks: string;
      reference: string;
    } | null;
    second_program: {
      progress: boolean | null;
      year: boolean | null;
      branch_a: boolean | null;
      branch_b: boolean | null;
      reference: string;
    } | null;
  };
};

export default function AcademicPlanner() {
  const token = useSelector(selectToken);
  const role = useSelector(selectUniversityRole);
  if (role !== 'student' || !token) return null;
  return <StudentPlanner key={token} token={token} />;
}

function StudentPlanner({ token }: { token: string }) {
  const { t } = useTranslation();
  const [result, setResult] = useState<Result>();
  const [draft, setDraft] = useState<AcademicRecord>();
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<Course[]>([]);
  const [importError, setImportError] = useState('');
  const [invalidRow, setInvalidRow] = useState(0);
  const label = (key: string) => t(`academicPlanner.${key}`);
  const status = (value: boolean | null) =>
    label(value === null ? 'unknown' : value ? 'yes' : 'no');

  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .get(academicPath, token, {}, controller.signal)
      .then(async (response) => {
        if (!response.ok) throw new Error('academic_unavailable');
        const loaded: Result = await response.json();
        if (!controller.signal.aborted) {
          setResult(loaded);
          setDraft(loaded.record);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setNotice('load_error');
      });
    return () => controller.abort();
  }, [token]);

  async function save() {
    if (!result || !draft || pending || importing || preview.length) return;
    setPending(true);
    setNotice('');
    try {
      const response = await apiClient.put(
        academicPath,
        { revision: result.revision, record: draft },
        token,
      );
      if (!response.ok) {
        setNotice(response.status === 409 ? 'conflict' : 'save_error');
        return;
      }
      const saved: Result = await response.json();
      setResult(saved);
      setDraft(saved.record);
      setNotice('saved');
    } catch {
      setNotice('save_error');
    } finally {
      setPending(false);
    }
  }

  async function previewFile(file: File) {
    setImporting(true);
    setImportError('');
    setInvalidRow(0);
    try {
      const form = new FormData();
      form.set('file', file);
      const response = await apiClient.postFormData(importPath, form, token);
      const data = await response.json();
      if (response.ok) setPreview(data.courses);
      else {
        setInvalidRow(Number(data.row) || 0);
        setImportError('import_invalid');
      }
    } catch {
      setImportError('import_invalid');
    } finally {
      setImporting(false);
    }
  }

  async function downloadTemplate() {
    setImportError('');
    try {
      const response = await apiClient.get(importPath, token);
      if (!response.ok) throw new Error('academic_template_unavailable');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'vinhunigpt-grades.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setImportError('import_invalid');
    }
  }

  if (!draft || !result)
    return (
      <p className="p-4" role="status">
        {label(notice || 'loading')}
      </p>
    );
  const summary = result.summary;
  const secondProgram = summary.second_program;
  const existingCourses = new Set(
    draft.courses.map(
      ({ code, status }) => `${code.trim().toLowerCase()}:${status}`,
    ),
  );
  const cannotAppend =
    draft.courses.length + preview.length > 250 ||
    preview.some(({ code, status }) =>
      existingCourses.has(`${code.toLowerCase()}:${status}`),
    );
  const setCourse = (index: number, patch: Partial<Course>) =>
    setDraft({
      ...draft,
      courses: draft.courses.map((course, position) =>
        position === index ? { ...course, ...patch } : course,
      ),
    });

  return (
    <main className="mx-auto h-full w-full max-w-6xl space-y-5 overflow-y-auto px-4 py-6">
      <header>
        <h1 className="text-2xl font-semibold">{label('title')}</h1>
        <p className="text-muted-foreground">{label('disclaimer')}</p>
      </header>
      <section
        className="grid grid-cols-2 gap-3 md:grid-cols-3"
        aria-label={label('summary')}
      >
        {summaryFields.map((key) => (
          <Card key={key} padding="sm">
            <div>
              <p className="text-muted-foreground text-sm">{label(key)}</p>
              <p className="text-xl font-semibold">{summary[key] ?? '—'}</p>
            </div>
          </Card>
        ))}
      </section>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        className="space-y-5"
      >
        <Card>
          <h2 className="text-lg font-semibold">{label('profile')}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {profileFields.map((field) => (
              <label key={field} className="grid gap-1 text-sm">
                {label(field)}
                <Input
                  value={draft[field] ?? ''}
                  type={textFields.includes(field) ? 'text' : 'number'}
                  step={field === 'target_gpa' ? '0.01' : undefined}
                  onChange={(event) => {
                    const value = event.target.value;
                    setDraft({
                      ...draft,
                      [field]: textFields.includes(field)
                        ? value
                        : value === ''
                          ? null
                          : Number(value),
                    });
                  }}
                />
              </label>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={draft.ledger_complete}
              onCheckedChange={(checked) =>
                setDraft({ ...draft, ledger_complete: checked === true })
              }
            />
            {label('ledger_complete')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            {label('first_term')}
            <select
              value={String(draft.first_term)}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  first_term:
                    event.target.value === 'null'
                      ? null
                      : event.target.value === 'true',
                })
              }
            >
              <option value="null">{label('unknown')}</option>
              <option value="true">{label('yes')}</option>
              <option value="false">{label('no')}</option>
            </select>
          </label>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend>{label('second_program')}</legend>
            {eligibilityFields.map((field) => (
              <div key={field} className="grid gap-1 text-sm">
                <span id={`${field}-label`}>{label(field)}</span>
                <Select
                  value={String(draft[field] ?? null)}
                  onValueChange={(value) =>
                    setDraft({
                      ...draft,
                      [field]: value === 'null' ? null : value === 'true',
                    })
                  }
                >
                  <SelectTrigger
                    className="w-full min-w-0"
                    aria-labelledby={`${field}-label`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="null">{label('unknown')}</SelectItem>
                    <SelectItem value="true">{label('yes')}</SelectItem>
                    <SelectItem value="false">{label('no')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ))}
          </fieldset>
        </Card>
        <Card>
          <h2 className="text-lg font-semibold">{label('courses')}</h2>
          <div className="grid gap-2 py-2">
            <Button
              type="button"
              variant="outline"
              className="w-fit"
              onClick={() => void downloadTemplate()}
            >
              {label('import_template')}
            </Button>
            <label className="grid gap-1 text-sm">
              {label('import_file')}
              <Input
                type="file"
                accept=".csv,.xlsx"
                disabled={pending || importing || !!preview.length}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  if (file) void previewFile(file);
                }}
              />
            </label>
            {importError && (
              <p role="alert">
                {invalidRow
                  ? t('academicPlanner.import_row', { row: invalidRow })
                  : label(importError)}
              </p>
            )}
            {preview.length > 0 && (
              <div className="grid gap-2">
                <h3 className="font-medium">{label('import_preview')}</h3>
                <ul className="max-h-44 list-disc overflow-auto pl-5">
                  {preview.map((course) => (
                    <li key={`${course.code}:${course.status}`}>
                      {course.code} · {course.name} ·{' '}
                      {course.score ?? course.grade ?? '—'}
                    </li>
                  ))}
                </ul>
                {cannotAppend && <p role="alert">{label('import_conflict')}</p>}
                <div className="flex gap-2">
                  <Button
                    type="button"
                    disabled={cannotAppend}
                    onClick={() => {
                      setDraft({
                        ...draft,
                        courses: [...draft.courses, ...preview],
                      });
                      setPreview([]);
                    }}
                  >
                    {label('import_append')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setPreview([])}
                  >
                    {label('import_cancel')}
                  </Button>
                </div>
              </div>
            )}
          </div>
          {draft.courses.map((course, index) => (
            <fieldset
              key={index}
              className="grid gap-2 rounded-md border p-3 sm:grid-cols-3 lg:grid-cols-4"
            >
              <legend className="px-1 text-sm">
                {course.code || label('course')}
              </legend>
              {(
                ['code', 'name', 'credits', 'year', 'term', 'score'] as const
              ).map((field) => (
                <label key={field} className="grid gap-1 text-sm">
                  {label(field)}
                  <Input
                    required={field !== 'name' && field !== 'score'}
                    value={course[field] ?? ''}
                    type={
                      field === 'code' || field === 'name' ? 'text' : 'number'
                    }
                    step={field === 'score' ? '0.01' : undefined}
                    disabled={field === 'score' && course.grade != null}
                    onChange={(event) =>
                      setCourse(index, {
                        [field]:
                          field === 'score'
                            ? event.target.value || null
                            : field === 'code' || field === 'name'
                              ? event.target.value
                              : Number(event.target.value),
                      })
                    }
                  />
                </label>
              ))}
              <label className="grid gap-1 text-sm">
                {label('grade')}
                <select
                  value={course.grade ?? ''}
                  disabled={course.score != null}
                  onChange={(event) =>
                    setCourse(index, { grade: event.target.value || null })
                  }
                >
                  <option value="">—</option>
                  {grades.map((grade) => (
                    <option key={grade}>{grade}</option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={course.status === 'planned'}
                  onCheckedChange={(checked) =>
                    setCourse(index, {
                      status: checked === true ? 'planned' : 'completed',
                    })
                  }
                />
                {label('planned')}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={course.required}
                  onCheckedChange={(checked) =>
                    setCourse(index, { required: checked === true })
                  }
                />
                {label('required')}
              </label>
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  setDraft({
                    ...draft,
                    courses: draft.courses.filter((_, i) => i !== index),
                  })
                }
              >
                {label('remove')}
              </Button>
            </fieldset>
          ))}
          <Button
            type="button"
            variant="outline"
            disabled={draft.courses.length >= 250}
            onClick={() =>
              setDraft({
                ...draft,
                courses: [
                  ...draft.courses,
                  {
                    code: '',
                    name: '',
                    grade: null,
                    score: null,
                    credits: 3,
                    year: Number(draft.current_year ?? 2026),
                    term: Number(draft.term ?? 1),
                    status: 'completed',
                    required: false,
                  },
                ],
              })
            }
          >
            {label('add')}
          </Button>
        </Card>
        <div className="flex items-center gap-3">
          <Button
            type="submit"
            disabled={pending || importing || !!preview.length}
          >
            {label('save')}
          </Button>
          {notice && <p role="status">{label(notice)}</p>}
        </div>
      </form>
      <Card>
        <h2 className="text-lg font-semibold">{label('warnings')}</h2>
        {!summary.rule_applies ? (
          <p>{label('no_rules')}</p>
        ) : (
          <>
            <ul className="space-y-2">
              {summary.warnings.map((warning) => (
                <li key={warning.rule}>
                  {label(warning.rule)} · {warning.value ?? '—'} /{' '}
                  {warning.threshold ?? '—'} · {label(warning.status)} ·{' '}
                  {warning.reference}
                </li>
              ))}
            </ul>
            {summary.graduation && (
              <section>
                <h3 className="font-medium">
                  {label('graduation')} · {summary.graduation.reference}
                </h3>
                <ul>
                  <li>
                    {label('required_credits')} ·{' '}
                    {status(summary.graduation.credits)}
                  </li>
                  <li>
                    {label('required_courses')} ·{' '}
                    {status(summary.graduation.required_courses)}
                  </li>
                  <li>{label('official_unverified')}</li>
                </ul>
              </section>
            )}
            {secondProgram && (
              <section>
                <h3 className="font-medium">
                  {label('second_program')} · {secondProgram.reference}
                </h3>
                <ul>
                  {(['progress', 'year', 'branch_a', 'branch_b'] as const).map(
                    (key) => (
                      <li key={key}>
                        {label(key === 'year' ? 'study_year' : key)} ·{' '}
                        {status(secondProgram[key])}
                      </li>
                    ),
                  )}
                </ul>
              </section>
            )}
          </>
        )}
        <Button variant="link" size="inline" asChild>
          <a href={summary.source.url} target="_blank" rel="noreferrer">
            {summary.source.document}
          </a>
        </Button>
      </Card>
    </main>
  );
}
