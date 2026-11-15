/*
 * Minimal stand-in for @types/react, used ONLY by tsconfig.offline.json in an
 * environment without internet access. It checks our own component props and
 * logic strictly, but treats intrinsic HTML attributes loosely. Real projects
 * (Phase 2+) use the official @types/react via tsconfig.json.
 */
declare module 'react' {
  export type ReactNode = any;
  // Phase 2 additions (offline stand-in only).
  export type ComponentType<P = Record<string, unknown>> = (props: P) => any;
  export function lazy<T>(load: () => Promise<{ default: T }>): T;
  export const Suspense: (props: { fallback?: any; children?: any }) => any;
  export type ReactElement = any;
  export type Key = string | number;
  export type SetStateAction<S> = S | ((prev: S) => S);
  export type Dispatch<A> = (value: A) => void;
  export function useState<S>(initial: S | (() => S)): [S, Dispatch<SetStateAction<S>>];
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useLayoutEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export interface MutableRefObject<T> { current: T }
  export interface RefObject<T> { current: T | null }
  export type Ref<T> = ((instance: T | null) => void) | RefObject<T> | null;
  export function useRef<T>(initial: T): MutableRefObject<T>;
  export function useRef<T>(initial: T | null): RefObject<T>;
  export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T;
  export function useCallback<T extends (...args: any[]) => any>(fn: T, deps: readonly unknown[]): T;
  export interface Context<T> { Provider: any; _default?: T }
  export function createContext<T>(value: T): Context<T>;
  export function useContext<T>(ctx: Context<T>): T;
  export function useId(): string;
  export const Fragment: any;
  export type CSSProperties = Record<string, string | number | undefined>;
  export interface SyntheticEvent<T = Element> { currentTarget: T; target: EventTarget & T; preventDefault(): void; stopPropagation(): void }
  export interface ChangeEvent<T = Element> extends SyntheticEvent<T> {}
  export interface FormEvent<T = Element> extends SyntheticEvent<T> {}
  export interface MouseEvent<T = Element> extends SyntheticEvent<T> {}
  export interface FocusEvent<T = Element> extends SyntheticEvent<T> { relatedTarget: EventTarget | null }
  export interface KeyboardEvent<T = Element> extends SyntheticEvent<T> { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }
  export type HTMLAttributes<T = Element> = { [prop: string]: any; __el?: T };
  export type ButtonHTMLAttributes<T = Element> = HTMLAttributes<T>;
  export type InputHTMLAttributes<T = Element> = HTMLAttributes<T>;
  export type SelectHTMLAttributes<T = Element> = HTMLAttributes<T>;
  export type TextareaHTMLAttributes<T = Element> = HTMLAttributes<T>;
}
declare module 'react/jsx-runtime' {
  export namespace JSX {
    interface Element {}
    interface ElementClass {}
    interface ElementAttributesProperty { props: {} }
    interface ElementChildrenAttribute { children: {} }
    interface IntrinsicAttributes { key?: string | number }
    interface IntrinsicElements { [el: string]: any }
  }
  export const jsx: any;
  export const jsxs: any;
  export const Fragment: any;
}
declare module 'react-dom/client' {
  export function createRoot(container: Element): { render(node: any): void; unmount(): void };
}
declare module '*.json' { const value: any; export default value; }
declare module '*.css' {}
