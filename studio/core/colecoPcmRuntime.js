// Packed PCM pump based on UNDERFOOT's PcmWait. Each byte holds two
// SN76489 attenuation nibbles in playback order.
export function renderColecoPcmRuntime(hasOs7Sound, hasSampledVoice = false) {
  const clearVoice = hasSampledVoice ? `    xor a
    ld (AMY_SAMPLE_VOICE_LINE),a
    ld (AMY_SAMPLE_VOICE_LINE+1),a
` : "";
  return `
AMY_PCM_START:
    ld a,(NO_NMI)
    or a
    ret nz
${clearVoice}${hasSampledVoice ? "AMY_PCM_START_SHARED:\n" : ""}    ld (AMY_PCM_POINTER),hl
    ld a,d
    or e
    jr z,AMY_PCM_STOP
    ld a,1
    ld (NO_NMI),a
    ld a,$C1
    ld (AMY_PCM_CARRIER),a
    ld a,$F0
    ld (AMY_PCM_CARRIER+4),a
    ld a,1
    ld (AMY_PCM_CARRIER+3),a
    ld a,$C1
    out ($FF),a
    xor a
    out ($FF),a
    ld a,$DF
    out ($FF),a
    ld (AMY_PCM_REMAINING),de
    xor a
    ld (NO_NMI),a
    ret

AMY_PCM_STOP:
    ld a,(NO_NMI)
    or a
    ret nz
${clearVoice}    ld hl,(AMY_PCM_REMAINING)
    ld a,h
    or l
    ret z
AMY_PCM_COMPLETE:
    ld hl,0
    ld (AMY_PCM_REMAINING),hl
    ld a,$DF
    out ($FF),a
    ret

${hasOs7Sound ? `; The BIOS reads the current tone-3 area via $7028. Supply the carrier
; only during output. Restore the BIOS pointer before updating schedules.
AMY_PCM_PLAY_SOUNDS:
    ld hl,(AMY_PCM_REMAINING)
    ld a,h
    or l
    jp z,PLAY_SOUNDS
    ld hl,($7028)
    push hl
    ld hl,AMY_PCM_CARRIER
    ld ($7028),hl
    call PLAY_SOUNDS
    pop hl
    ld ($7028),hl
    ret` : ""}

; Called with the new frame's NMI_FLAG cleared. C indicates a frame
; arrived. Return to the existing bounded wait path when idle or when
; the pump exhausts its own timeout.
AMY_PCM_FRAME:
${hasSampledVoice ? `    ld hl,(AMY_SAMPLE_VOICE_LINE)
    ld a,h
    or l
    jp nz,AMY_SAMPLE_VOICE_FRAME
` : ""}    ld a,(NO_NMI)
    or a
    ret nz
    ld de,(AMY_PCM_REMAINING)
    ld a,d
    or e
    ret z
    push ix
    ld ixl,96
    ld hl,(AMY_PCM_POINTER)
AMY_OPTIMIZER_TIMING_BEGIN_PCM:
AMY_PCM_PAIR:
    ld a,(hl)
    and $F0
    ld (AMY_PCM_CARRIER+4),a
    rrca
    rrca
    rrca
    rrca
    or $D0
    out ($FF),a
    nop
    nop
    ld b,23
AMY_PCM_DELAY_A:
    djnz AMY_PCM_DELAY_A
    ld a,(hl)
    and $0F
    ld c,a
    rlca
    rlca
    rlca
    rlca
    ld (AMY_PCM_CARRIER+4),a
    ld a,c
    or $D0
    out ($FF),a
    inc hl
    dec de
    nop
    nop
    ld b,18
AMY_PCM_DELAY_B:
    djnz AMY_PCM_DELAY_B
    ld a,(NMI_FLAG)
    or a
    jr nz,AMY_PCM_FRAME_READY
    ld a,d
    or e
    jr z,AMY_PCM_SAVE
    dec ixl
    jp nz,AMY_PCM_PAIR
    jr AMY_PCM_SAVE
AMY_OPTIMIZER_TIMING_END_PCM:
AMY_PCM_FRAME_READY:
    scf
AMY_PCM_SAVE:
    pop ix
    ld (AMY_PCM_POINTER),hl
    ld (AMY_PCM_REMAINING),de
    push af
    ld a,d
    or e
    call z,AMY_PCM_COMPLETE
    pop af
    ret
`.trim();
}
