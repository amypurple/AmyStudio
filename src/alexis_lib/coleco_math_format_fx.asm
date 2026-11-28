; -----------------------------------------------------------------------------
; ALEXIS fixed-point 8.8 formatting helpers
; Depends on: coleco_math_format_u8.asm   (AMY_U8_TO_ASCII3)
;             coleco_math_format_u8_2.asm (AMY_U8_TO_ASCII2)
; -----------------------------------------------------------------------------

; Convert the fractional byte of an unsigned 8.8 value into 0..99 hundredths.
; Input:  A = fractional byte
; Output: A = floor((A * 100) / 256)
; Strategy: A*100 = (A*16 + A*8 + A) * 4.
AMY_FX8_8_FRAC_TO_HUNDREDTHS:
    ld h,0
    ld l,a          ; HL = A
    ld d,h
    ld e,l          ; DE = A
    add hl,hl
    add hl,hl
    add hl,hl       ; HL = A*8
    ld b,h
    ld c,l          ; BC = A*8
    add hl,hl       ; HL = A*16
    add hl,bc       ; HL = A*24
    add hl,de       ; HL = A*25
    add hl,hl
    add hl,hl       ; HL = A*100
    ld a,h          ; A = floor(A*100/256)
    ret

; Format an unsigned 8.8 fixed-point value as "iii.ff".
; Input:  HL = fixed 8.8 value
;         DE = destination buffer (6 bytes)
; Output: writes exactly 6 ASCII chars
AMY_FX8_8_TO_ASCII6:
    ld a,l
    push af
    ld a,h
    call AMY_U8_TO_ASCII3
    inc de
    ld a,'.'
    ld (de),a
    inc de
    pop af
    push de
    call AMY_FX8_8_FRAC_TO_HUNDREDTHS
    pop de
    jp AMY_U8_TO_ASCII2

; Format a signed 8.8 fixed-point value as "siii.ff".
; Input:  HL = fixed 8.8 value
;         DE = destination buffer (7 bytes)
; Output: writes exactly 7 ASCII chars, using leading space for non-negative values
AMY_SFX8_8_TO_ASCII7:
    ld a,' '
    bit 7,h
    jr z,AMY_SFX8_8_TO_ASCII7_SIGN
    ld a,'-'
AMY_SFX8_8_TO_ASCII7_SIGN:
    ld (de),a
    inc de
    jp z,AMY_FX8_8_TO_ASCII6
    xor a
    sub l
    ld l,a
    ld a,0
    sbc a,h
    ld h,a
    jp AMY_FX8_8_TO_ASCII6
