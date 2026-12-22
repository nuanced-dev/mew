---
name: mew-schema
description: Check Codex app-server protocol compatibility or generate temporary TypeScript bindings for Mew local sessions.
---

# Check the local protocol

Record the target CLI version. From the root with a fresh output directory, inspect the installed generator before using it.

```sh
codex --version
codex app-server generate-ts --help
codex app-server generate-ts \
  --out evidence/protocol
```

## Trace a request

Compare generated request, response, error and notification types with [the local adapter](../../../local.cts). Check initialization, thread resume, turn IDs and interruption. Distinguish omitted optional fields from explicit nulls. Trace late completion after cancellation and process exit.

Reproduce changed payloads with synthetic events in [local tests](../../../test/local.test.cts). Run `npm run build` followed by `node --test out/build/test/local.test.cjs`. Report version differences and unsupported cases. Keep generated bindings out of the runtime and public diff.
