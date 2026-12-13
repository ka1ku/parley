#!/usr/bin/env node
import { argv } from "node:process";
import { ensureHelper, helperStatus } from "./helper.js";

const CHECK = "--check";

if (argv.includes(CHECK)) {
  console.log(helperStatus());
} else {
  ensureHelper();
}
