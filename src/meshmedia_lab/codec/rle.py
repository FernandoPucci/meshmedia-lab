"""Deterministic byte-oriented Run-Length Encoding (RLE) codec."""

class RleError(ValueError):
    """Malformed RLE stream or invalid expanded size."""


def rle_encode(data: bytes) -> bytes:
    """Encode runs/literals of 1..128 bytes; runs start at length two."""
    source = bytes(data)
    out = bytearray()
    i = 0
    while i < len(source):
        run = 1
        while i + run < len(source) and source[i + run] == source[i] and run < 128:
            run += 1
        if run >= 2:
            out.extend((0x80 | (run - 1), source[i]))
            i += run
            continue
        start = i
        i += 1
        while i < len(source) and i - start < 128:
            if i + 1 < len(source) and source[i] == source[i + 1]:
                break
            i += 1
        # Keep one byte of a run of three or more in the literal packet when
        # the run follows literals. This is the canonical Issue #60 vector
        # convention (run-of-three becomes literal-one + run-of-two).
        if i < len(source) and 0 < i - start < 128:
            run = 1
            while i + run < len(source) and source[i + run] == source[i] and run < 128:
                run += 1
            if run >= 3:
                i += 1
        literal = source[start:i]
        out.append(len(literal) - 1)
        out.extend(literal)
    return bytes(out)


def rle_decode(data: bytes, expected_size: int | None = None) -> bytes:
    """Decode one complete unit and optionally require an exact output size."""
    encoded = bytes(data)
    if expected_size is not None and (type(expected_size) is not int or expected_size < 0):
        raise RleError("expected_size must be a non-negative integer or None")
    out = bytearray()
    i = 0
    while i < len(encoded):
        control = encoded[i]
        i += 1
        length = (control & 0x7F) + 1
        if control & 0x80:
            if i >= len(encoded):
                raise RleError("truncated run packet: missing value")
            if expected_size is not None and len(out) + length > expected_size:
                raise RleError("RLE output exceeds expected size")
            out.extend((encoded[i],) * length)
            i += 1
        else:
            end = i + length
            if end > len(encoded):
                raise RleError("truncated literal packet")
            if expected_size is not None and len(out) + length > expected_size:
                raise RleError("RLE output exceeds expected size")
            out.extend(encoded[i:end])
            i = end
    if expected_size is not None and len(out) != expected_size:
        raise RleError(f"RLE output has {len(out)} bytes; expected {expected_size}")
    return bytes(out)


__all__ = ["RleError", "rle_encode", "rle_decode"]
