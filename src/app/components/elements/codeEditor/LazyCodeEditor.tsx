import { lazy, Suspense } from "solid-js";
import type { CodeEditorProps } from "./CodeEditor.types";

const CodeEditorImpl = lazy(() =>
  import("./CodeEditor").then((m) => ({ default: m.CodeEditor })),
);

export function CodeEditor(props: CodeEditorProps) {
  return (
    <Suspense fallback={<div class={props.class} aria-busy="true" />}>
      <CodeEditorImpl {...props} />
    </Suspense>
  );
}
