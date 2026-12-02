// Reads GraphQL operation names and their query IDs out of X's client bundles. Shared by the runtime cache
// (runtime-query-ids.ts) and the maintenance updater (scripts/update-query-ids.ts), so both pair codes the same way.

const QUERY_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

// A name and a code are paired only when they are keys of one object literal. Both keys start right after the
// object's "{" or a ",", and anything between them must be further keys of the same object with a simple value: a
// quoted string without quotes or backslashes inside, or an identifier, number or dotted name. So a pair never spans
// two objects (no brace), two statements (no semicolon) or two string literals (no key starts inside a string).
const KEY = String.raw`[A-Za-z_$][\w$]*`;
const SIMPLE_VALUE = String.raw`(?:"[^"\\\n]*"|'[^'\\\n]*'|[\w$.!-]+)`;
const OTHER_KEYS = String.raw`(?:\s*,\s*${KEY}\s*:\s*${SIMPLE_VALUE}){0,20}`;
const NAME = String.raw`operationName\s*:\s*(["'])([^"'\\\n]+)\1`;
const CODE = String.raw`queryId\s*:\s*(["'])([^"'\\\n]+)\3`;
const CODE_FIRST = String.raw`queryId\s*:\s*(["'])([^"'\\\n]+)\1`;
const NAME_SECOND = String.raw`operationName\s*:\s*(["'])([^"'\\\n]+)\3`;

const OPERATION_PATTERNS = [
  // The module export of current bundles: e.exports={queryId:"...",operationName:"CreateTweet",operationType:...}.
  { regex: new RegExp(String.raw`e\.exports=\{${CODE_FIRST}\s*,\s*${NAME_SECOND}`, 'g'), name: 4, code: 2 },
  { regex: new RegExp(String.raw`e\.exports=\{${NAME}\s*,\s*${CODE}`, 'g'), name: 2, code: 4 },
  // Any other object literal that holds both keys.
  { regex: new RegExp(String.raw`[{,]\s*${NAME}${OTHER_KEYS}\s*,\s*${CODE}`, 'g'), name: 2, code: 4 },
  { regex: new RegExp(String.raw`[{,]\s*${CODE_FIRST}${OTHER_KEYS}\s*,\s*${NAME_SECOND}`, 'g'), name: 4, code: 2 },
] as const;

/** Every operation name in the bundle with the query ID of its own object, in pattern order; a name may repeat. */
function extractOperationQueryIds(bundle: string): Array<{ operationName: string; queryId: string }> {
  const pairs: Array<{ operationName: string; queryId: string }> = [];
  for (const pattern of OPERATION_PATTERNS) {
    for (const match of bundle.matchAll(pattern.regex)) {
      const operationName = match[pattern.name];
      const queryId = match[pattern.code];
      if (operationName && queryId && QUERY_ID_REGEX.test(queryId)) {
        pairs.push({ operationName, queryId });
      }
    }
  }
  return pairs;
}

/** Adds to `found` the first code of each operation in `targets` that the bundle pairs and `found` lacks. */
export function collectTargetQueryIds(bundle: string, targets: ReadonlySet<string>, found: Map<string, string>): void {
  for (const { operationName, queryId } of extractOperationQueryIds(bundle)) {
    if (targets.has(operationName) && !found.has(operationName)) {
      found.set(operationName, queryId);
    }
  }
}
