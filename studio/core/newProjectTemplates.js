import { STARTER_GAME_TEMPLATE } from "./starterGameTemplate.generated.js";

const TEMPLATES = Object.freeze({
  cartridge: {
    label: "ColecoVision Cartridge",
    platform: "colecovision-cartridge",
    memoryProfile: "colecovision_legacy_sdcc",
    medium: "rom",
    source: ["' ColecoVision cartridge", "text screen", "print at 10,11, \"NEW PROJECT\"", "screen on"].join("\n")
  },
  starter: {
    label: "Game starter: a hero you move with the joystick",
    platform: "colecovision-cartridge",
    memoryProfile: "colecovision_legacy_sdcc",
    medium: "rom",
    source: STARTER_GAME_TEMPLATE.source
  },
  sgm: {
    label: "ColecoVision + Super Game Module",
    platform: "colecovision-cartridge",
    memoryProfile: "colecovision_legacy_sdcc",
    medium: "rom",
    experimental: true,
    source: [
      "' ColecoVision + Super Game Module",
      "' The memory line gives 20 KB of variables instead of 1 KB.",
      "' A console without the module shows a notice instead of crashing.",
      "memory \"colecovision-sgm\"",
      "u8 Map[4096]",
      "text screen",
      "print at 8,10, \"SUPER GAME MODULE\"",
      "' One soft note on the module's AY chip: channel 0, 440 Hz, fading out.",
      "ay mute",
      "ay mix tone 1 noise 0",
      "ay tone 0, hz 440",
      "ay envelope 0, 6000",
      "ay volume 0, 16",
      "screen on"
    ].join("\n")
  },
  megacart: {
    label: "ColecoVision MegaCart",
    platform: "colecovision-megacart",
    memoryProfile: "colecovision_legacy_sdcc",
    medium: "rom",
    experimental: true,
    source: [
      "' MegaCart project: fixed code safely consumes exported bank data.",
      "bank rom 128",
      "u8 BankBuffer[8]",
      "text screen",
      "call bank 2, Bank2Setup",
      "copy Bank2Data from bank 2 count 8 to vram.name + 328",
      "decompress mdkrle Bank2Compressed from bank 2 to vram.name + 360",
      "copy Bank2Data from bank 2 count 8 to BankBuffer",
      "print at 7,9, \"MEGACART PROJECT\"",
      "screen on"
    ].join("\n")
  },
  fujinet: {
    label: "ColecoVision FujiNet",
    platform: "colecovision-fujinet",
    memoryProfile: "colecovision-fujinet",
    medium: "rom",
    experimental: true,
    source: [
      "' FujiNet mailbox prototype. The build reserves $F800-$FFFF.",
      "memory \"colecovision-fujinet\"",
      "u8 FujiPresent = 0",
      "text screen",
      "asm {",
      "  call FN_PRESENT",
      "  jr nz,FujiAbsent",
      "  ld a,1",
      "  ld (amy(FujiPresent)),a",
      "FujiAbsent:",
      "}",
      "if FujiPresent = 1 then",
      "  print at 7,10, \"FUJINET DETECTED\"",
      "else",
      "  print at 5,10, \"FUJINET NOT DETECTED\"",
      "end if",
      "print at 3,12, \"MAILBOX PROTOTYPE TARGET\"",
      "screen on",
      "include \"include/fujinet_mailbox.inc\""
    ].join("\n")
  },
  "fujinet-appbank": {
    label: "ColecoVision FujiNet APPBANK",
    platform: "colecovision-fujinet-appbank",
    memoryProfile: "colecovision-fujinet-appbank",
    medium: "rom",
    experimental: true,
    source: [
      "' FujiNet APPBANK: resident program plus switchable 8K pages.",
      "memory \"colecovision-fujinet-appbank\"",
      "text screen",
      "print at 4,9, \"FUJINET APPBANK PROJECT\"",
      "print at 4,11, \"PAGE 0 IS RESIDENT\"",
      "screen on",
      "include \"include/fujinet_mailbox.inc\""
    ].join("\n")
  },
  "adam-eos": {
    label: "ADAM Native EOS",
    platform: "adam-native-program",
    memoryProfile: "adam-eos-application",
    medium: "dsk",
    experimental: false,
    source: ["' Native Coleco ADAM EOS project", "' BOOT and GAME are separate outputs; OS7 is not assumed.", "sub start:", "  ' Add native EOS application code in the project source files.", "end sub"].join("\n")
  },
  "adam-hybrid": {
    label: "ADAM OS7 + EOS Hybrid",
    platform: "adam-disk",
    memoryProfile: "adam-os7-eos-drivers",
    medium: "dsk",
    experimental: false,
    source: ["' ADAM hybrid project", "' OS7 supplies the game runtime; EOS supplies storage and ADAM devices.", "text screen", "print at 8,11, \"OS7 + EOS PROJECT\"", "screen on"].join("\n")
  },
  "adam-compatibility": {
    label: "ADAM Compatibility Media",
    platform: "adam-disk",
    memoryProfile: "colecovision_legacy_sdcc",
    medium: "dsk",
    experimental: true,
    source: ["' ColecoVision-compatible program packaged for ADAM", "text screen", "print at 7,11, \"ADAM COMPATIBILITY\"", "screen on"].join("\n")
  }
});

export function listNewProjectTemplates() {
  return Object.entries(TEMPLATES).map(([id, value]) => ({ id, ...value }));
}

export function createProjectFromTemplate(baseProject, { templateId = "cartridge", projectName, medium } = {}) {
  const template = TEMPLATES[templateId];
  if (!template) throw new Error(`Unknown project template '${templateId}'.`);
  const name = String(projectName || "amy-project").trim() || "amy-project";
  const selectedMedium = normalizeMedium(template, medium);
  const target = {
    platform: selectedMedium === "ddp" && template.platform === "adam-disk" ? "adam-data-pack" : template.platform,
    medium: selectedMedium
  };
  if (templateId === "sgm") target.hardware = ["sgm1"];
  if (templateId === "megacart") target.romSizeKb = 128;
  const project = {
    ...baseProject,
    projectName: name,
    memoryProfile: template.memoryProfile,
    target,
    sourceText: template.source,
    projectFiles: [],
    generatedAsm: ""
  };
  if (templateId === "starter") {
    // The hero's drawing travels with the project, so the Assets tab can open it.
    for (const file of STARTER_GAME_TEMPLATE.files) project.projectFiles.push({ ...file, source: "template" });
  } else if (templateId === "megacart") {
    const manifest = {
      version: 2,
      projectName: name,
      target,
      outputs: [
        { name: "FIXED", type: "fixed-bank", sources: [{ path: "main.amy", kind: "amy" }] },
        { name: "BANK1", type: "switchable-bank", bank: 1, sources: [{ path: "banks/bank1.asm", kind: "asm" }] },
        { name: "BANK2", type: "switchable-bank", bank: 2, exports: ["Bank2Setup", "Bank2Data", "Bank2Compressed"], sources: [{ path: "banks/bank2.amy", kind: "amy" }] }
      ]
    };
    project.projectFiles.push(textProjectFile("project.amy.json", JSON.stringify(manifest, null, 2), "json"));
    project.projectFiles.push(textProjectFile("banks/bank1.asm", "; Logical BANK 1 is visible at $C000 after BANK SELECT 1\norg $C000\nBank1Data: db \"BANK ONE\"", "asm-source"));
    project.projectFiles.push(textProjectFile("banks/bank2.amy", "' Bank-local Amy files contain procedures and ROM data only.\nsub Bank2Setup:\n  return\nend sub\n\ndata Bank2Data bytes = 66,65,78,75,32,84,87,79\n\n' MDK-RLE raw block: length byte 7 means 8 following bytes, then $FF ends.\ndata Bank2Compressed bytes = 7,67,79,77,80,82,69,83,83,$FF", "amy-source"));
  } else if (templateId === "fujinet-appbank") {
    const manifest = {
      version: 2,
      projectName: name,
      target,
      memoryProfile: template.memoryProfile,
      outputs: [
        { name: "WINDOW", type: "appbank-window", sources: [{ path: "main.amy", kind: "amy" }] },
        { name: "PAGE1", type: "appbank-page", page: 1, sources: [{ path: "pages/page1.asm", kind: "asm" }] }
      ]
    };
    project.projectFiles.push(textProjectFile("project.amy.json", JSON.stringify(manifest, null, 2), "json"));
    project.projectFiles.push(textProjectFile("pages/page1.asm", "; APPBANK page 1 is visible at $C000-$DFFF\norg $C000\nPage1Data: db \"FUJINET PAGE ONE\"", "asm-source"));
  } else if (target.platform.startsWith("adam-")) {
    const manifest = {
      version: 2,
      projectName: name,
      target,
      memoryProfile: template.memoryProfile,
      outputs: defaultAdamOutputs(templateId, template.memoryProfile)
    };
    project.projectFiles.push(textProjectFile("project.amy.json", JSON.stringify(manifest, null, 2), "json"));
    if (templateId === "adam-hybrid" || templateId === "adam-compatibility") {
      project.projectFiles.push(textProjectFile("src/boot.asm", genericHybridBootSource(), "asm-source"));
      project.projectFiles.push(textProjectFile("src/expansion-loader.asm", genericHybridLoaderSource(), "asm-source"));
    }
  }
  return project;
}

function normalizeMedium(template, medium) {
  const value = String(medium || template.medium).toLowerCase();
  if (template.platform.startsWith("colecovision-")) return "rom";
  return value === "ddp" ? "ddp" : "dsk";
}

function defaultAdamOutputs(templateId, memoryProfile) {
  const outputs = [{ name: "BOOT", type: "boot", memoryProfile: "adam-eos-boot-block", sources: [] }];
  if (templateId !== "adam-eos") {
    outputs.push({ name: "GAME", type: "program", memoryProfile, sources: [{ path: "main.amy", kind: "amy" }] });
  } else {
    outputs.push({ name: "GAME", type: "program", memoryProfile: "adam-eos-application", sources: [{ path: "main.amy", kind: "amy" }] });
  }
  return outputs;
}

function textProjectFile(path, text, kind) {
  const bytes = new TextEncoder().encode(`${text}\n`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return { path, kind, source: "generated", base64: btoa(binary) };
}

function genericHybridBootSource() {
  return `; EOS loads this one-block bootstrap at $C800.
org $C800
    di
    ld sp,$2FF0
    ld hl,LoaderImage
    ld de,$2000
    ld bc,LoaderEnd-LoaderImage
    ldir
    jp $2000
LoaderImage:
    db {{LOADER_BYTES}}
LoaderEnd:`;
}

function genericHybridLoaderSource() {
  return `; Load the padded 32 KB OS7 image into expansion RAM, then enter console mode.
org $2000
ADAM_MEDIA_DEVICE equ {{ADAM_DEVICE}}
    di
    ld sp,$2FF0
    ld hl,3
    ld (NextBlock),hl
    ld ix,$8000
    ld a,{{PROGRAM_BLOCKS}}
    ld (BlocksLeft),a
LoadNext:
    ld de,(NextBlock)
    ld bc,0
    ld hl,$3000
    ld a,ADAM_MEDIA_DEVICE
ReadRetry:
    call $FCF3
    jr nz,ReadRetry
    ld hl,(NextBlock)
    inc hl
    ld (NextBlock),hl
    ld a,$0B
    out ($7F),a
    ld hl,$3000
    push ix
    pop de
    ld bc,$0400
    ldir
    ld bc,$0400
    add ix,bc
    ld a,$03
    out ($7F),a
    ld a,(BlocksLeft)
    dec a
    ld (BlocksLeft),a
    jr nz,LoadNext
{{PAD_PROGRAM_WINDOW}}
    ld a,$0B
    out ($7F),a
    jp $0000
NextBlock: dw 0
BlocksLeft: db 0`;
}
