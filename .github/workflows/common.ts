import type { StepConfig } from "gagen";

const wasiSdkVersion = "29";
const wasiSdkDir = `wasi-sdk-${wasiSdkVersion}.0-x86_64-linux`;
const binaryenVersion = "version_133";
// for wasm2c, which makes C of Flow's parser
const wabtVersion = "1.0.42";

export const setupBuildEnvSteps: readonly StepConfig[] = [
  { name: "Checkout", uses: "actions/checkout@v6" },
  { uses: "denoland/setup-deno@v2" },
  {
    uses: "actions/setup-dotnet@v5",
    with: { "dotnet-version": "11.0.x" },
  },
  {
    uses: "actions/setup-node@v6",
    with: { "node-version": "24.x" },
  },
  {
    name: "Install WASI SDK, Binaryen and WABT",
    run: [
      `curl -sSfL https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-${wasiSdkVersion}/${wasiSdkDir}.tar.gz | tar xz -C "$RUNNER_TEMP"`,
      `echo "WASI_SDK_PATH=$RUNNER_TEMP/${wasiSdkDir}" >> "$GITHUB_ENV"`,
      `curl -sSfL https://github.com/WebAssembly/binaryen/releases/download/${binaryenVersion}/binaryen-${binaryenVersion}-x86_64-linux.tar.gz | tar xz -C "$RUNNER_TEMP"`,
      `echo "BINARYEN=$RUNNER_TEMP/binaryen-${binaryenVersion}/bin" >> "$GITHUB_ENV"`,
      `curl -sSfL https://github.com/WebAssembly/wabt/releases/download/${wabtVersion}/wabt-${wabtVersion}-linux-x64.tar.gz | tar xz -C "$RUNNER_TEMP"`,
      `echo "WABT=$RUNNER_TEMP/wabt-${wabtVersion}" >> "$GITHUB_ENV"`,
    ],
  },
];

export const buildPluginSteps: readonly StepConfig[] = [
  { name: "Install prettier's and the prettier plugins' dependencies", run: "deno task setup" },
  { name: "Build", run: "deno task build" },
  {
    // adds the outputs of the schema's code examples, which the release uploads with the schema
    name: "Generate config schema",
    run:
      "deno run -A --minimum-dependency-age=0 jsr:@dprint/automation@0.14.4/tasks/publish-schema target/plugin.wasm deployment/schema.json --extension ts",
  },
];
