declare const performance: {
  now(): number
}

declare function atob(data: string): string

declare class URL {
  readonly href: string
  readonly pathname: string
  constructor(url: string | URL, base?: string | URL)
}

interface ImportMeta {
  readonly url: string
}

declare class TextEncoder {
  readonly encoding: string
  encode(input?: string): Uint8Array
  encodeInto(source: string, destination: Uint8Array): { read: number; written: number }
}

declare class TextDecoder {
  readonly encoding: string
  constructor(label?: string)
  decode(input?: Uint8Array | ArrayBuffer): string
}

declare module 'node:fs' {
  export function readFileSync(path: string | URL, encoding: 'utf8' | 'utf-8'): string
  const fs: {
    readFileSync: typeof readFileSync
  }
  export default fs
}

declare module 'node:crypto' {
  export interface Hash {
    update(data: string | Uint8Array): Hash
    digest(encoding: 'hex' | 'base64'): string
  }
  export function createHash(algorithm: string): Hash
  const crypto: {
    createHash: typeof createHash
  }
  export default crypto
}

declare module 'node:test' {
  export interface TestContext {
    name: string
    test(name: string, fn: (t: TestContext) => void | Promise<void>): Promise<void>
  }
  export type TestFn = (t: TestContext) => void | Promise<void>
  export function test(name: string, fn: TestFn): Promise<void>
  export function describe(name: string, fn: () => void | Promise<void>): Promise<void>
  export function it(name: string, fn: TestFn): Promise<void>
  export function before(fn: () => void | Promise<void>): void
  export function after(fn: () => void | Promise<void>): void
  export function beforeEach(fn: () => void | Promise<void>): void
  export function afterEach(fn: () => void | Promise<void>): void
  export default test
}

declare module 'node:assert/strict' {
  function assert(value: unknown, message?: string | Error): asserts value
  namespace assert {
    function ok(value: unknown, message?: string | Error): asserts value
    function equal<T>(actual: unknown, expected: T, message?: string | Error): asserts actual is T
    function notEqual(actual: unknown, expected: unknown, message?: string | Error): void
    function deepEqual<T>(actual: unknown, expected: T, message?: string | Error): asserts actual is T
    function notDeepEqual(actual: unknown, expected: unknown, message?: string | Error): void
    function match(string: string, regexp: RegExp, message?: string | Error): void
    function doesNotMatch(string: string, regexp: RegExp, message?: string | Error): void
    function throws(block: () => unknown, error?: RegExp | Error | ((err: unknown) => boolean), message?: string): void
    function doesNotThrow(block: () => unknown, message?: string): void
    function rejects(block: (() => Promise<unknown>) | Promise<unknown>, error?: RegExp | Error | ((err: unknown) => boolean), message?: string): Promise<void>
    function fail(message?: string | Error): never
  }
  export = assert
}
