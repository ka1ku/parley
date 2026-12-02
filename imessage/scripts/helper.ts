import { argv } from "node:process";
import { ensureHelper, helperStatus } from "../src/helper";

const CHECK = "--check";

if (argv.includes(CHECK)) {
  console.log(helperStatus());
} else {
  ensureHelper();
}
