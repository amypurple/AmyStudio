// Nonblocking sampled voice sequencer. Events are materialized by the compiler,
// so the wait loop pays no pitch or trim arithmetic at sample time.
export function renderColecoSampledVoiceRuntime() {
  return `
AMY_SAMPLE_VOICE_START:
    ld a,(NO_NMI)
    or a
    ret nz
    push hl
    call AMY_PCM_STOP
    pop hl
    ld a,(hl)
    inc hl
    ld (AMY_SAMPLE_VOICE_BIAS),a
    ld (AMY_SAMPLE_VOICE_LINE),hl
    xor a
    ld (AMY_SAMPLE_VOICE_GAP),a
    ret

AMY_SAMPLE_VOICE_LOAD:
    ld hl,(AMY_SAMPLE_VOICE_LINE)
    ld e,(hl)
    inc hl
    ld d,(hl)
    inc hl
    ld a,d
    or e
    jr z,AMY_SAMPLE_VOICE_END
    push de
    ld e,(hl)
    inc hl
    ld d,(hl)
    inc hl
    ld a,(hl)
    inc hl
    ld (AMY_SAMPLE_VOICE_DELAY),a
    ld a,(hl)
    inc hl
    ld (AMY_SAMPLE_VOICE_GAP),a
    ld (AMY_SAMPLE_VOICE_LINE),hl
    pop hl
    jp AMY_PCM_START_SHARED

AMY_SAMPLE_VOICE_END:
    ld hl,0
    ld (AMY_SAMPLE_VOICE_LINE),hl
    jp AMY_PCM_COMPLETE

AMY_SAMPLE_VOICE_FRAME:
    ld a,(NO_NMI)
    or a
    ret nz
    ld de,(AMY_PCM_REMAINING)
    ld a,d
    or e
    jr nz,AMY_SAMPLE_VOICE_BEGIN
    ld a,(AMY_SAMPLE_VOICE_GAP)
    or a
    jr z,AMY_SAMPLE_VOICE_FILL
    dec a
    ld (AMY_SAMPLE_VOICE_GAP),a
    ret
AMY_SAMPLE_VOICE_FILL:
    call AMY_SAMPLE_VOICE_LOAD
    ld de,(AMY_PCM_REMAINING)
    ld a,d
    or e
    ret z
AMY_SAMPLE_VOICE_BEGIN:
    push ix
    ld ixl,240

AMY_OPTIMIZER_TIMING_BEGIN_SAMPLE_VOICE:
AMY_SAMPLE_VOICE_RELOAD:
    ld a,(AMY_SAMPLE_VOICE_DELAY)
    ld ixh,a
    ld hl,(AMY_PCM_POINTER)
AMY_SAMPLE_VOICE_PAIR:
    ld a,(hl)
    rrca
    rrca
    rrca
    rrca
    call AMY_SAMPLE_VOICE_WRITE
    ld b,ixh
AMY_SAMPLE_VOICE_HIGH_DELAY:
    djnz AMY_SAMPLE_VOICE_HIGH_DELAY
    ld a,(hl)
    call AMY_SAMPLE_VOICE_WRITE
    inc hl
    dec de
    ld b,ixh
AMY_SAMPLE_VOICE_LOW_DELAY:
    djnz AMY_SAMPLE_VOICE_LOW_DELAY
    dec ixl
    ld a,(NMI_FLAG)
    or a
    jr nz,AMY_SAMPLE_VOICE_FRAME_READY
    ld a,d
    or e
    jr z,AMY_SAMPLE_VOICE_ADVANCE
    ld a,ixl
    or a
    jr nz,AMY_SAMPLE_VOICE_PAIR
    jr AMY_SAMPLE_VOICE_SAVE

AMY_SAMPLE_VOICE_ADVANCE:
    call AMY_PCM_COMPLETE
    ld a,(AMY_SAMPLE_VOICE_GAP)
    or a
    jr nz,AMY_SAMPLE_VOICE_IDLE
    ld a,ixl
    or a
    jr z,AMY_SAMPLE_VOICE_IDLE
    call AMY_SAMPLE_VOICE_LOAD
    ld de,(AMY_PCM_REMAINING)
    ld a,d
    or e
    jr nz,AMY_SAMPLE_VOICE_RELOAD
AMY_SAMPLE_VOICE_IDLE:
    or a
    pop ix
    ret

AMY_SAMPLE_VOICE_FRAME_READY:
    scf
AMY_SAMPLE_VOICE_SAVE:
    ld (AMY_PCM_POINTER),hl
    ld (AMY_PCM_REMAINING),de
    push af
    ld a,d
    or e
    call z,AMY_PCM_COMPLETE
    pop af
    pop ix
    ret

AMY_SAMPLE_VOICE_WRITE:
    and $0F
    ld c,a
    ld a,(AMY_SAMPLE_VOICE_BIAS)
    add a,c
    cp 16
    jr c,AMY_SAMPLE_VOICE_LEVEL_OK
    ld a,15
AMY_SAMPLE_VOICE_LEVEL_OK:
    ld c,a
    rlca
    rlca
    rlca
    rlca
    ld (AMY_PCM_CARRIER+4),a
    ld a,c
    or $D0
    out ($FF),a
    ret
AMY_OPTIMIZER_TIMING_END_SAMPLE_VOICE:
`.trim();
}
