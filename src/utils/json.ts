/** RPC replies and stored values must be plain JSON: a field set to `undefined` fails the whole call (`rpc.invalid_output`). */
export const json = <T>(value: T): T => JSON.parse(JSON.stringify(value ?? {}));
