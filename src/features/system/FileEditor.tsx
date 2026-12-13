import { useState } from 'preact/hooks';
import { useData } from '../../lib/hooks';
import { readFile, writeFile } from '../../lib/rpc';
import { AsyncButton, Card, ErrorBox, Loading } from '../../ui/kit';
import { attempt } from '../../ui/toast';

export function FileEditor(props: {
  path: string;
  title: string;
  hint: string;
  validate?: (text: string) => string | undefined;
  afterSave?: () => Promise<unknown>;
}) {
  const file = useData(() => readFile(props.path));
  const [text, setText] = useState<string>();
  const value = text ?? file.data ?? '';
  const invalid = props.validate?.(value);
  return (
    <Card
      title={props.title}
      actions={
        <AsyncButton
          kind="primary"
          small
          disabled={text === undefined || !!invalid}
          onClick={() =>
            attempt(async () => {
              await writeFile(props.path, value.endsWith('\n') ? value : `${value}\n`);
              await props.afterSave?.();
              setText(undefined);
              file.reload();
            }, `${props.path} saved`)
          }
        >
          Save
        </AsyncButton>
      }
    >
      <ErrorBox error={file.error ?? invalid} />
      {file.status === 'loading' ? (
        <Loading lines={6} />
      ) : (
        <textarea value={value} onInput={(e) => setText(e.currentTarget.value)} spellcheck={false} />
      )}
      <p class="muted small">{props.hint}</p>
    </Card>
  );
}
