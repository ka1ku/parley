export type TextEffect = "confetti" | "fireworks" | "balloons";

export type TextPart = {
  type: "text";
  value: string;
  react?: true;
  effect?: TextEffect;
  asksName?: true;
  repliesToPrevious?: true;
};

export type Part =
  | TextPart
  | { type: "link"; value: string }
  | { type: "contact" }
  | { type: "pause"; ms: number };

export function pause(ms: number): Part {
  return { type: "pause", ms };
}

export function withLink(text: string, link: string): Part[] {
  return [
    { type: "text", value: text },
    { type: "link", value: link },
  ];
}

export function textParts(values: string[]): Part[] {
  return values.map(toTextPart);
}

function toTextPart(value: string): Part {
  return { type: "text", value };
}
