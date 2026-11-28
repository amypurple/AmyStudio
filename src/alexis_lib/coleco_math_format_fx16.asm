; -----------------------------------------------------------------------------
; ALEXIS fixed-point 16.16 formatting helpers
; Depends on: coleco_math_format.asm    (AMY_U16_TO_ASCII5)
;             coleco_math_format_u8_2.asm (AMY_U8_TO_ASCII2)
;             coleco_math_fx16_core.asm (AMY_FX16_16_NEG)
;             coleco_math_fx16_mul_helpers.asm (AMY_U16_MUL32_TO_TMP)
; -----------------------------------------------------------------------------

; Scratch copy used so formatting can negate a temporary value without touching
; the source variable. Keep it in the tail of AMY_BUFFER32 so it resolves to a
; concrete address even in builds that only pull formatting helpers.
AMY_FX16_16_FMT_WORK EQU AMY_BUFFER32+25

; Convert a 16-bit fractional part (0..65535) into 0..99 hundredths.
; Input:  HL = fractional word
; Output: A = approximate floor((HL * 100) / 65536)
; Note:
;   Use the high fractional byte as an 8.8-style fraction. This keeps the
;   formatter compact and is exact for common values like .00, .25, .50, .75.
AMY_FX16_16_FRAC_TO_HUNDREDTHS:
    ld l,h
    ld h,0
    ld d,h
    ld e,l
    add hl,hl
    add hl,hl
    add hl,hl
    ld b,h
    ld c,l
    add hl,hl
    add hl,bc
    add hl,de
    add hl,hl
    add hl,hl
    ld a,h
    ret

; Format a 16-bit fractional part (0..65535) as four decimal digits.
; Input:  HL = fractional word
;         DE = destination buffer (4 bytes)
; Output: writes exactly 4 ASCII digits
; Notes:
;   Repeatedly multiply the remaining fraction by 10. The high word gives the
;   next decimal digit, and the low word becomes the new remainder.
AMY_FX16_16_FRAC_TO_ASCII4:
    push ix
    push de
    pop ix
    call AMY_FX16_16_FRAC_DECIMAL_STEP
    add a,$30
    ld (ix+0),a
    call AMY_FX16_16_FRAC_DECIMAL_STEP
    add a,$30
    ld (ix+1),a
    call AMY_FX16_16_FRAC_DECIMAL_STEP
    add a,$30
    ld (ix+2),a
    call AMY_FX16_16_FRAC_DECIMAL_STEP
    add a,$30
    ld (ix+3),a
    pop ix
    ret

; Multiply a 16-bit fractional remainder by ten.
; Input:  HL = remainder
; Output: A = next decimal digit, HL = next remainder
; Clobbers: BC, DE
AMY_FX16_16_FRAC_DECIMAL_STEP:
    ld d,h
    ld e,l
    ld bc,0
    add hl,hl
    rl c
    rl b
    add hl,hl
    rl c
    rl b
    add hl,de
    jr nc,AMY_FX16_16_FRAC_DECIMAL_STEP_NO_CARRY
    inc bc
AMY_FX16_16_FRAC_DECIMAL_STEP_NO_CARRY:
    add hl,hl
    rl c
    rl b
    ld a,c
    ret

; Format a signed 16.16 value as "sddddd.ff".
; Input:  HL = pointer to 4-byte value in RAM
;         DE = destination buffer (9 bytes)
; Output: writes exactly 9 ASCII bytes
AMY_FX16_16_TO_ASCII9:
    push hl
    inc hl
    inc hl
    inc hl
    ld a,(hl)
    pop hl
    bit 7,a
    ld a,' '
    jr z,AMY_FX16_16_TO_ASCII9_SIGN
    ld a,'-'
AMY_FX16_16_TO_ASCII9_SIGN:
    ld (de),a
    inc de
    ld bc,4
    push de
    ld de,AMY_FX16_16_FMT_WORK
    ldir
    jr z,AMY_FX16_16_TO_ASCII9_COPY_DONE
    ld hl,AMY_FX16_16_FMT_WORK
    call AMY_FX16_16_NEG
AMY_FX16_16_TO_ASCII9_COPY_DONE:
    pop de
AMY_FX16_16_TO_ASCII9_RENDER:
    ld hl,(AMY_FX16_16_FMT_WORK+2)
    call AMY_U16_TO_ASCII5
    inc de
    ld a,'.'
    ld (de),a
    inc de
    ld hl,(AMY_FX16_16_FMT_WORK+0)
    push de
    call AMY_FX16_16_FRAC_TO_HUNDREDTHS
    pop de
    jp AMY_U8_TO_ASCII2

; Format a signed 16.16 value as "sddddd.ffff".
; Input:  HL = pointer to 4-byte value in RAM
;         DE = destination buffer (11 bytes)
; Output: writes exactly 11 ASCII bytes
AMY_FX16_16_TO_ASCII11:
    push hl
    inc hl
    inc hl
    inc hl
    ld a,(hl)
    pop hl
    bit 7,a
    ld a,' '
    jr z,AMY_FX16_16_TO_ASCII11_SIGN
    ld a,'-'
AMY_FX16_16_TO_ASCII11_SIGN:
    ld (de),a
    inc de
    ld bc,4
    push de
    ld de,AMY_FX16_16_FMT_WORK
    ldir
    jr z,AMY_FX16_16_TO_ASCII11_COPY_DONE
    ld hl,AMY_FX16_16_FMT_WORK
    call AMY_FX16_16_NEG
AMY_FX16_16_TO_ASCII11_COPY_DONE:
    pop de
AMY_FX16_16_TO_ASCII11_RENDER:
    ld hl,(AMY_FX16_16_FMT_WORK+2)
    call AMY_U16_TO_ASCII5
    inc de
    ld a,'.'
    ld (de),a
    inc de
    ld hl,(AMY_FX16_16_FMT_WORK+0)
    jp AMY_FX16_16_FRAC_TO_ASCII4
