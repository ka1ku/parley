export class ItemUtils {
  static firstOf<T>(items: T[], what: string): T {
    const [first] = items;
    if (first === undefined) {
      throw new Error(`no ${what}`);
    }
    return first;
  }
}
