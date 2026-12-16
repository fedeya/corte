// The part of Bun's foreign function interface the window uses. The workspace doesn't install
// Bun's types, whose globals clash with Node's. Each type of value is a number to Bun; here each
// is told apart, so a symbol's return type follows from the type it's declared with.
declare module "bun:ffi" {
  type Kind<Name extends string> = number & { readonly ffi: Name }
  export const FFIType: {
    readonly bool: Kind<"bool">
    readonly i32: Kind<"i32">
    readonly u32: Kind<"u32">
    readonly u64: Kind<"u64">
    readonly ptr: Kind<"ptr">
    readonly cstring: Kind<"cstring">
    readonly void: Kind<"void">
  }
  export const suffix: string
  /** A C string returned by a call, read as text with `String(value)`. */
  export interface CString {
    toString(): string
  }
  /** What a call returns for a value of `kind`: a pointer is a number, or null for none. */
  type Returned<Of> =
    Of extends Kind<"bool">
      ? boolean
      : Of extends Kind<"ptr">
        ? number | null
        : Of extends Kind<"cstring">
          ? CString
          : Of extends Kind<"void">
            ? void
            : number
  interface Declared {
    readonly args: ReadonlyArray<number>
    readonly returns: number
  }
  export interface Library<Symbols extends Record<string, Declared>> {
    readonly symbols: {
      readonly [Name in keyof Symbols]: (...args: ReadonlyArray<unknown>) => Returned<Symbols[Name]["returns"]>
    }
    close(): void
  }
  export function dlopen<const Symbols extends Record<string, Declared>>(
    path: string,
    symbols: Symbols,
  ): Library<Symbols>
}
