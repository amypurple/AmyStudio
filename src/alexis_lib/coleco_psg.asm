; Direct SN76489/SN76496 control for calculated gameplay effects.

; B=channel 0..2, HL=10-bit tone period.
AMY_PSG_TONE:
    ld a,b
    and $03
    add a,a
    add a,a
    add a,a
    add a,a
    add a,a
    or $80
    ld b,a
    ld a,l
    and $0F
    or b
    out ($FF),a
    add hl,hl
    add hl,hl
    add hl,hl
    add hl,hl
    ld a,h
    and $3F
    out ($FF),a
    ret

; B=channel 0..3, C=attenuation 0..15 (0 loudest, 15 silent).
AMY_PSG_VOLUME:
    ld a,b
    and $03
    add a,a
    add a,a
    add a,a
    add a,a
    add a,a
    or $90
    ld b,a
    ld a,c
    and $0F
    or b
    out ($FF),a
    ret

; B=mode (0 periodic, nonzero white), C=rate 0..3.
AMY_PSG_NOISE:
    ld a,b
    or a
    ld a,$E0
    jr z,AMY_PSG_NOISE_RATE
    or $04
AMY_PSG_NOISE_RATE:
    ld b,a
    ld a,c
    and $03
    or b
    out ($FF),a
    ret
