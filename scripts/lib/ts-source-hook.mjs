// The vendored loyalty-backend source is the owner's original TypeScript, copied as-is.
// Node 24 can strip types itself; this tiny resolve hook only maps its ESM-style ".js"
// relative imports to the matching ".ts" source files so we do not have to edit them.
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const vendorMarker = "/vendor/loyalty-backend/";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.startsWith(".") &&
      specifier.endsWith(".js") &&
      context.parentURL &&
      context.parentURL.startsWith("file:") &&
      context.parentURL.includes(vendorMarker)
    ) {
      const candidate = new URL(`${specifier.slice(0, -3)}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) {
        return { url: candidate.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

