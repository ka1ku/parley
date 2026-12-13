import type { Reporter } from "../errors/reporter.js";
import type { Timer } from "./plugin.js";

const timersRunning = new Set<Timer>();

export async function runTimer(timer: Timer, reporter: Reporter) {
  if (timersRunning.has(timer)) {
    return;
  }
  timersRunning.add(timer);
  try {
    await timer.run();
    reporter.recovered();
  } catch (error) {
    reporter.report(timer.label, error);
  } finally {
    timersRunning.delete(timer);
  }
}
