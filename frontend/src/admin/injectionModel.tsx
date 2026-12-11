import { adminText } from './adminText';
import { Alert, AlertDescription, AlertTitle } from '../components/ui/alert';

/** What the prompt-injection model costs here, as the admin guardrails and defaults routes report it. */
export type InjectionModel = {
  /** The operator's switch (`DECISION_INJECTION_ENABLED`) and a usable model. */
  enabled: boolean;
  runtime: string | null;
  // One check on a user message on this server; null until the model has
  // been measured.
  predicted_input_s: number | null;
  /** The deadline the chat-time check runs within. */
  timeout_s: number;
};

const fmtSeconds = (s: number) => `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;

/** How the administrator turns the model on, while it is off. */
export function InjectionModelOff() {
  return (
    <Alert variant="info" role="note">
      <AlertDescription>
        {adminText('the_prompt_injection_model_is_off')}{' '}
        <code className="font-mono">DECISION_INJECTION_ENABLED=true</code>{' '}
        {adminText('in_the_server_s_environment')}
      </AlertDescription>
    </Alert>
  );
}

/**
 * The prompt-injection model's cost on a user message on this server and,
 * when a check would outlast its deadline, the warning that messages go
 * unchecked; or, while the model is off, how to turn it on.
 */
export function InjectionModelNotice({ model }: { model: InjectionModel }) {
  if (!model.enabled) return <InjectionModelOff />;
  const predicted = model.predicted_input_s;
  const runtime = model.runtime ? ` (${model.runtime})` : '';
  return (
    <div className="flex flex-col gap-3">
      <Alert variant="info" role="note">
        <AlertDescription>
          {predicted === null
            ? adminText('cost_on_this_server_measured_after')
            : `Checking a user message adds about ${fmtSeconds(predicted)} on this server${runtime}.`}
        </AlertDescription>
      </Alert>
      {predicted !== null && predicted > model.timeout_s && (
        <Alert variant="warning">
          <AlertTitle>{adminText('the_check_will_time_out_on')}</AlertTitle>
          <AlertDescription>
            {adminText('one_check_takes_longer_than_its')}{' '}
            {fmtSeconds(model.timeout_s)}{' '}
            {adminText('deadline_so_messages_are_recorded_as')}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
