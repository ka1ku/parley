export function recordCalls<T extends object>(target: T, label: string, log: string[]): T {
  return new Proxy(target, new CallRecorder(label, log));
}

class CallRecorder<T extends object> implements ProxyHandler<T> {
  constructor(
    private readonly label: string,
    private readonly log: string[],
  ) {}

  get = (target: T, property: string | symbol): unknown => {
    const value: unknown = Reflect.get(target, property);
    if (typeof property !== "string" || !isMethod(value)) {
      return value;
    }
    return new RecordedMethod(target, `${this.label}.${property}`, value, this.log).call;
  };
}

class RecordedMethod {
  constructor(
    private readonly target: object,
    private readonly name: string,
    private readonly method: (...args: unknown[]) => unknown,
    private readonly log: string[],
  ) {}

  readonly call = (...args: unknown[]): unknown => {
    this.log.push(this.name);
    return this.method.apply(this.target, args);
  };
}

function isMethod(value: unknown): value is (...args: unknown[]) => unknown {
  return typeof value === "function";
}
