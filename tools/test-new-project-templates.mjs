#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createProjectFromTemplate, listNewProjectTemplates } from "../studio/core/newProjectTemplates.js";

const styles = readFileSync(new URL("../studio/styles.css", import.meta.url), "utf8");
assert.match(styles, /\.new-project-dialog__medium\[hidden\]\s*\{\s*display:\s*none;/);
assert.match(styles, /\.project-file__name\s*\{[^}]*flex:\s*none;[^}]*white-space:\s*nowrap;[^}]*text-overflow:\s*ellipsis;/s);
assert.match(styles, /\.project-file__meta\s*\{[^}]*min-width:\s*0;[^}]*text-overflow:\s*ellipsis;/s);
import { validateAmyBuildProject } from "../studio/core/projectTargets.js";
import { transpileAmyForTest } from "./lib/transpile-amy-test.mjs";

const base = { version: 2, sourceLang: "amy", projectFiles: [], generatedAsm: "old" };
const templates = listNewProjectTemplates();
assert.equal(templates.length, 9);
const starter = createProjectFromTemplate(base, { templateId: "starter", projectName: "Starter" });
assert.deepEqual(starter.projectFiles.map((file) => file.path), ["objects/Hero.amyobj.json"]);
assert.match(starter.sourceText, /' >>> amy-tool object-composer:Hero[\s\S]*draw object Hero frame Pose at X,Y using sprite 0/);
assert.equal(templates.find(({ id }) => id === "adam-eos").experimental, false);
assert.equal(templates.find(({ id }) => id === "adam-hybrid").experimental, false);
const cartridge = createProjectFromTemplate(base, { templateId: "cartridge", projectName: "Test" });
assert.equal(cartridge.target.platform, "colecovision-cartridge");
assert.equal(cartridge.target.medium, "rom");
assert.equal(cartridge.projectFiles.length, 0);

const sgm = createProjectFromTemplate(base, { templateId: "sgm", projectName: "SGM Test" });
assert.equal(sgm.target.platform, "colecovision-cartridge");
assert.deepEqual(sgm.target.hardware, ["sgm1"]);
assert.match(sgm.sourceText, /ay mute/);

const megaCart = createProjectFromTemplate(base, { templateId: "megacart", projectName: "Bank Test" });
assert.equal(megaCart.target.platform, "colecovision-megacart");
assert.equal(megaCart.target.romSizeKb, 128);
assert.deepEqual(megaCart.projectFiles.map((file) => file.path), [
  "project.amy.json", "banks/bank1.asm", "banks/bank2.amy"
]);
const megaCartManifest = JSON.parse(Buffer.from(megaCart.projectFiles[0].base64, "base64").toString("utf8"));
assert.equal(megaCartManifest.outputs[1].type, "switchable-bank");
assert.equal(megaCartManifest.outputs[1].sources[0].kind, "asm");
assert.deepEqual(megaCartManifest.outputs[2].exports, ["Bank2Setup", "Bank2Data", "Bank2Compressed"]);
assert.match(megaCart.sourceText, /call bank 2, Bank2Setup/);
assert.match(megaCart.sourceText, /copy Bank2Data from bank 2 count 8 to vram\.name/);
assert.match(megaCart.sourceText, /decompress mdkrle Bank2Compressed from bank 2/);
assert.match(megaCart.sourceText, /copy Bank2Data from bank 2 count 8 to BankBuffer/);
const megaCartBank2 = Buffer.from(megaCart.projectFiles[2].base64, "base64").toString("utf8");
assert.match(megaCartBank2, /data Bank2Compressed bytes/);
assert.equal(validateAmyBuildProject(megaCartManifest).ok, true);
const megaCartMain = transpileAmyForTest(megaCart.sourceText);
assert.equal(megaCartMain.ok, true, megaCartMain.log);
assert.deepEqual(megaCartMain.metadata.megaCart.imports.map(({ operation, kind }) => ({ operation: operation || "call", kind })), [
  { operation: "call", kind: "procedure" },
  { operation: "copy-vram", kind: "data" },
  { operation: "decompress-vram", kind: "data" },
  { operation: "copy-ram", kind: "data" }
]);

const fujinet = createProjectFromTemplate(base, { templateId: "fujinet", projectName: "Fuji Test" });
assert.equal(fujinet.target.platform, "colecovision-fujinet");
assert.equal(fujinet.memoryProfile, "colecovision-fujinet");
assert.match(fujinet.sourceText, /memory "colecovision-fujinet"/);

const fujinetAppBank = createProjectFromTemplate(base, { templateId: "fujinet-appbank", projectName: "net-pages" });
assert.equal(fujinetAppBank.target.platform, "colecovision-fujinet-appbank");
assert.equal(fujinetAppBank.memoryProfile, "colecovision-fujinet-appbank");
assert.match(fujinetAppBank.sourceText, /memory "colecovision-fujinet-appbank"/);
assert.ok(fujinetAppBank.projectFiles.some((file) => file.path === "pages/page1.asm"));
assert.match(fujinet.sourceText, /include "include\/fujinet_mailbox\.inc"/);
const fujinetMain = transpileAmyForTest(fujinet.sourceText);
assert.equal(fujinetMain.ok, true, fujinetMain.log);

const eos = createProjectFromTemplate(base, { templateId: "adam-eos", projectName: "EOS Test", medium: "ddp" });
assert.equal(eos.target.platform, "adam-native-program");
assert.equal(eos.target.medium, "ddp");
assert.equal(eos.memoryProfile, "adam-eos-application");
assert.equal(eos.projectFiles[0].path, "project.amy.json");
const manifest = JSON.parse(Buffer.from(eos.projectFiles[0].base64, "base64").toString("utf8"));
assert.equal(manifest.target.medium, "ddp");
assert.equal(manifest.outputs[0].memoryProfile, "adam-eos-boot-block");

const hybrid = createProjectFromTemplate(base, { templateId: "adam-hybrid", medium: "ddp" });
assert.equal(hybrid.target.platform, "adam-data-pack");
assert.equal(hybrid.memoryProfile, "adam-os7-eos-drivers");
assert.deepEqual(hybrid.projectFiles.map((file) => file.path), [
  "project.amy.json", "src/boot.asm", "src/expansion-loader.asm"
]);
assert.match(Buffer.from(hybrid.projectFiles[1].base64, "base64").toString("utf8"), /\{\{LOADER_BYTES\}\}/);
assert.match(Buffer.from(hybrid.projectFiles[2].base64, "base64").toString("utf8"), /ADAM_MEDIA_DEVICE equ \{\{ADAM_DEVICE\}\}/);
console.log("New project templates: PASS");
