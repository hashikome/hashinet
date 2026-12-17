import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const config = JSON.parse(read("deploy/release.json"));
const known = new Set<string>([
  ...config.allowedInputs,
  ...Object.keys(config.images),
  "RELEASE_ATTEMPT",
]);
const inputs = (manifest: string) =>
  [...manifest.matchAll(/\$\{([A-Z0-9_]+)(?::\?[^}]*)?(?::-[^}]*)?\}/g)].map((match) => match[1]);

// The shared release action refuses anything this configuration doesn't name, so a stack change
// that isn't reflected here would stop the next release.
describe("deploy/release.json", () => {
  test("covers every input the stacks read and the template lists", () => {
    for (const path of [config.application.manifest, config.migration.manifest])
      for (const name of inputs(read(path))) expect(known).toContain(name);
    const stack = read(".env.example").split("The deployment's stack")[1] ?? "";
    for (const [, name] of stack.matchAll(/^# ([A-Z0-9_]+)=/gm)) expect(known).toContain(name);
  });

  test("names exactly the images the stacks run", () => {
    const used = new Set<string>();
    for (const path of [config.application.manifest, config.migration.manifest])
      for (const [, name] of read(path).matchAll(/^\s*image: \$\{([A-Z0-9_]+)/gm))
        if (name) used.add(name);
    expect([...used].sort()).toEqual(Object.keys(config.images).sort());
  });

  test("names the migration stack's one service", () => {
    const stack = Bun.YAML.parse(read(config.migration.manifest)) as {
      services: Record<string, unknown>;
    };
    expect(Object.keys(stack.services)).toEqual([config.migration.service]);
  });

  // on-failure leaves a service down after a clean exit, as a stop signal from outside gives one (workspace
  // stack-files.md). The migration runs once and stays out of this.
  test("restarts every long-running service after any exit", () => {
    const stack = Bun.YAML.parse(read(config.application.manifest)) as {
      services: Record<string, { deploy?: { restart_policy?: { condition?: string } } }>;
    };
    const not = Object.entries(stack.services)
      .filter(([, s]) => (s.deploy?.restart_policy?.condition ?? "any") !== "any")
      .map(([name]) => name);
    expect(not).toEqual([]);
  });

  test("runs the migration the stack declares", () => {
    const stack = Bun.YAML.parse(read(config.migration.manifest)) as {
      services: Record<string, { command: string[] }>;
    };
    expect(stack.services[config.migration.service]?.command).toEqual(config.migration.command);
  });
});
