import { useEffect, useRef, useState } from "preact/hooks";

type CodeBlockProps = {
  readonly code: string;
  readonly lang?: string;
  readonly className?: string;
  readonly embedded?: boolean;
};

const copyToClipboard = (text: string, onDone: () => void) =>
  navigator.clipboard?.writeText(text).then(onDone, () => undefined);

const highlightElement = (el: HTMLElement | null) => {
  // @ts-ignore: Prism is optionally loaded via CDN on the client
  if (el && globalThis.Prism?.highlightElement) {
    // @ts-ignore: Prism is optionally loaded via CDN on the client
    globalThis.Prism.highlightElement(el);
  }
};

export const CodeBlock = ({
  code,
  lang = "bash",
  className = "",
  embedded = false,
}: CodeBlockProps) => {
  const ref = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => highlightElement(ref.current), [code]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <div class={`relative group min-w-0 ${className}`}>
      <button
        type="button"
        onClick={() => copyToClipboard(code, () => setCopied(true))}
        aria-label={copied ? "Copied code snippet" : "Copy code snippet"}
        class={`absolute z-10 px-2 py-1 rounded-md border border-slate-700 bg-slate-800/90 hover:bg-slate-700 text-[11px] font-mono text-slate-300 hover:text-white transition-colors ${
          embedded ? "top-0 right-0" : "top-2.5 right-2.5"
        }`}
      >
        {copied ? "Copied" : "Copy"}
      </button>
      <pre
        class={embedded
          ? "overflow-x-auto text-[13px] leading-relaxed text-slate-200 font-mono pr-16"
          : "bg-slate-900 border border-slate-700 rounded-xl p-4 pr-16 overflow-x-auto text-sm leading-relaxed text-slate-200 font-mono"}
      >
        <code ref={ref} class={`language-${lang}`}>
          {code}
        </code>
      </pre>
    </div>
  );
};
