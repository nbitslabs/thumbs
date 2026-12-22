import type { Args } from "./value.ts";
export const KEY_COMMANDS = new Map([
  ["back", "Back"],
  ["home", "Home"],
]);
export const MAX_TYPED_TEXT = 2000;
export interface Property {
  type: "string" | "number" | "integer" | "boolean";
  description: string;
  enum?: string[];
  minimum?: number;
  maximum?: number;
  maxLength?: number;
}
export interface ToolDescriptor {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: object; required: string[]; additionalProperties: false };
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}
export class ToolDefinition {
  name: string;
  description: string;
  readOnly: boolean;
  properties: Map<string, Property>;
  required: string[];
  constructor(
    name: string,
    description: string,
    readOnly: boolean,
    properties: [string, Property][] = [],
    required: string[] = [],
  ) {
    this.name = name;
    this.description = description;
    this.readOnly = readOnly;
    this.properties = new Map(properties);
    this.required = required;
  }
  descriptor(): ToolDescriptor {
    return {
      name: this.name,
      description: this.description,
      inputSchema: {
        type: "object",
        properties: Object.fromEntries(this.properties),
        required: this.required,
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: this.readOnly,
        destructiveHint: !this.readOnly,
        idempotentHint: this.readOnly,
        openWorldHint: true,
      },
    };
  }
  validate(args: Args): void {
    for (const name of this.required) if (!args.has(name)) throw new Error(`Missing ${name}.`);
    for (const entry of args.values) {
      const prop = this.properties.get(entry[0]);
      if (!prop) throw new Error("Unsupported tool argument.");
      validateProperty(args, entry[0], prop);
    }
  }
}
function validateProperty(args: Args, name: string, prop: Property): void {
  if (prop.type === "string") {
    validateString(args, name, prop);
  } else if (prop.type === "boolean") args.boolean(name);
  else {
    const value = args.number(name, 0, prop.minimum ?? -Infinity, prop.maximum ?? Infinity);
    if (prop.type === "integer" && !Number.isInteger(value)) throw new Error(`Invalid ${name}.`);
  }
}
function validateString(args: Args, name: string, prop: Property): void {
  const raw = args.string(name);
  const value = name === "key" ? raw.toLowerCase() : raw;
  if (prop.maxLength !== undefined && value.length > prop.maxLength)
    throw new Error(`${name} must be at most ${prop.maxLength} characters.`);
  if (prop.enum && !prop.enum.includes(value)) throw new Error(`Unsupported ${name}.`);
}
function str(description: string, values?: string[]): Property {
  return values ? { type: "string", description, enum: values } : { type: "string", description };
}
function bool(description: string): Property {
  return { type: "boolean", description };
}
function num(description: string, min: number, max: number, integer = false): Property {
  return { type: integer ? "integer" : "number", description, minimum: min, maximum: max };
}
const target: [string, Property][] = [
  ["ref", str("Element ref, e.g. e12.")],
  ["text", str("Visible target label.")],
  ["x", num("Screenshot x.", 0, 16384)],
  ["y", num("Screenshot y.", 0, 16384)],
];
const observe: [string, Property] = [
  "observe",
  str("Verify resulting screen (default tree).", ["none", "tree", "screenshot", "both"]),
];
export function toolDefinitions(): ToolDefinition[] {
  return [
    new ToolDefinition("phone_status", "Check hdc link, lock state and foreground before acting.", true),
    new ToolDefinition(
      "get_device_state",
      "Model, Harmony API, screen, lock, battery and coordinate space.",
      true,
    ),
    new ToolDefinition("screenshot", "Capture a JPEG screenshot at the exact coordinate space size.", true, [
      ["include_tree", bool("Also return UI tree.")],
    ]),
    new ToolDefinition(
      "read_screen_text",
      "Run local OCR on the full-resolution screen. Returns text lines with screenshot-grid bounds.",
      true,
      [
        ["query", str("Optional substring filter (case/width/Han-space insensitive).")],
        ["max_lines", num("Maximum OCR items returned, default 100.", 0, 1000, true)],
      ],
    ),
    new ToolDefinition("get_ui_tree", 'Accessible [eN] Type "text" {flags} @l,t,r,b tree.', true, [
      [
        "detail",
        str("Tree detail, default compact. Use full for missing nodes or labels.", ["compact", "full"]),
      ],
      ["all_nodes", bool("Include containers (full detail only).")],
      ["include_invisible", bool("Include invisible nodes (full detail only).")],
      ["app_only", bool("Exclude system UI.")],
      ["max_nodes", num("Maximum nodes.", 10, 5000, true)],
    ]),
    new ToolDefinition(
      "find_elements",
      "Find text/description/id/key/hint and placeholder labels. Exact matches rank first.",
      true,
      [
        ["query", str("Search query.")],
        ["clickable_only", bool("Only clickable targets.")],
        ["limit", num("Result limit.", 1, 200, true)],
      ],
      ["query"],
    ),
    new ToolDefinition(
      "wait_for",
      "Poll for UI text appearing or disappearing without input.",
      true,
      [
        ["text", str("Text to wait for.")],
        ["gone", bool("Wait for disappearance instead.")],
        ["timeout_ms", num("Timeout, default 10000.", 0, 60000, true)],
        ["poll_ms", num("Polling interval.", 50, 2000, true)],
      ],
      ["text"],
    ),
    new ToolDefinition("list_apps", "List installed bundle names, optionally filtered.", true, [
      ["filter", str("Bundle substring.")],
    ]),
    new ToolDefinition("tap", "Tap a ref, text or screenshot point. Guarded; gesture only.", false, [
      ...target,
      observe,
    ]),
    new ToolDefinition("swipe", "Finger motion by direction or x1,y1,x2,y2; optional ref region.", false, [
      ["x1", num("Start x.", 0, 16384)],
      ["y1", num("Start y.", 0, 16384)],
      ["x2", num("End x.", 0, 16384)],
      ["y2", num("End y.", 0, 16384)],
      ["direction", str("Finger direction.", ["up", "down", "left", "right"])],
      ["ref", str("Region ref.")],
      ["duration_ms", num("Duration converted to hdc speed.", 50, 5000, true)],
      observe,
    ]),
    new ToolDefinition(
      "scroll",
      "Scroll a list or page in content direction and report movement or end of list.",
      false,
      [
        ["direction", str("Content direction to reveal.", ["down", "up", "left", "right"])],
        ["amount", str("Scroll distance, default page.", ["page", "half"])],
        ["fraction", num("Custom scroll distance fraction (0.1–1), overrides amount.", 0.1, 1)],
        ["ref", str("Optional scrollable container ref; defaults to largest visible list.")],
        observe,
      ],
      ["direction"],
    ),
    new ToolDefinition(
      "type_text",
      "Insert text into focused field or target ref/target_text/x/y. Never credentials or codes.",
      false,
      [
        ["text", { ...str("Text to insert."), maxLength: MAX_TYPED_TEXT }],
        ["ref", str("Field ref.")],
        ["target_text", str("Field label/id.")],
        ["x", num("Field x.", 0, 16384)],
        ["y", num("Field y.", 0, 16384)],
        [
          "clear",
          bool("Select all and delete the focused draft before typing; empty text skips replacement."),
        ],
        [
          "submit",
          bool(
            "Press Enter after typing. Navigate keys require a focused search field; trusted keys must confirm before sending or submitting.",
          ),
        ],
        observe,
      ],
      ["text"],
    ),
    new ToolDefinition(
      "press_key",
      "Back/Home available for navigate keys. Other keys refused.",
      false,
      [
        ["key", str("back or home.", [...KEY_COMMANDS.keys()])],
        ["count", num("Repeat count.", 1, 10, true)],
        observe,
      ],
      ["key"],
    ),
    new ToolDefinition(
      "open_app",
      "Launch an app from your configured app list while unlocked and awake.",
      false,
      [["name", str("Configured Chinese or English app name, or bundle.")], observe],
      ["name"],
    ),
  ];
}

// Runtime reads use the same bounds that clients receive in the schema.
export function toolNumber(tool: string, args: Args, name: string, fallback: number): number {
  const property = toolDefinitions()
    .find((definition) => definition.name === tool)
    ?.properties.get(name);
  if (!property || property.minimum === undefined || property.maximum === undefined)
    throw new Error("Missing numeric tool schema.");
  return args.number(name, fallback, property.minimum, property.maximum);
}
