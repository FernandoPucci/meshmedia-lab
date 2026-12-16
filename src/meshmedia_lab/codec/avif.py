"""Optional AVIF codec backed by Pillow or pillow-avif-plugin.

The codec is intentionally independent from MM1. It produces and consumes
complete AVIF byte streams; protocol metadata and fragmentation are handled by
the caller.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from io import BytesIO
from typing import TYPE_CHECKING, Any

from meshmedia_lab.media import (
    CODEC_AVIF,
    MAX_IMAGE_HEIGHT,
    MAX_IMAGE_WIDTH,
    ImageMetadata,
)

if TYPE_CHECKING:
    from PIL.Image import Image as PillowImage

_SUBSAMPLING_VALUES = {"4:0:0", "4:2:0", "4:2:2", "4:4:4"}


class AvifCodecUnavailableError(RuntimeError):
    """Raised when Pillow has no AVIF encoder and decoder registered."""


class AvifEncodingError(ValueError):
    """Raised when a Pillow image cannot be encoded as AVIF."""


class AvifDecodingError(ValueError):
    """Raised when bytes cannot be decoded as the expected AVIF image."""


@dataclass(frozen=True, slots=True)
class EncodedAvifImage:
    """A complete AVIF stream together with its encoded image dimensions."""

    width: int
    height: int
    data: bytes

    def __post_init__(self) -> None:
        if type(self.width) is not int or self.width <= 0:
            raise AvifEncodingError("AVIF width must be a positive integer")
        if type(self.height) is not int or self.height <= 0:
            raise AvifEncodingError("AVIF height must be a positive integer")
        if self.width > MAX_IMAGE_WIDTH or self.height > MAX_IMAGE_HEIGHT:
            raise AvifEncodingError(
                "AVIF dimensions must be at most "
                f"{MAX_IMAGE_WIDTH}x{MAX_IMAGE_HEIGHT}"
            )
        try:
            data = bytes(self.data)
        except (TypeError, ValueError) as error:
            raise AvifEncodingError("AVIF data must be bytes-like") from error
        if not data:
            raise AvifEncodingError("AVIF data cannot be empty")
        object.__setattr__(self, "data", data)

    @property
    def metadata(self) -> ImageMetadata:
        """Return the MM1 metadata used by the legacy AVIF path."""

        return ImageMetadata(
            width=self.width,
            height=self.height,
            levels=0,
            codec=CODEC_AVIF,
        )


class AvifEncoder:
    """Encode a Pillow image as AVIF with explicit encoder parameters."""

    def __init__(
        self,
        *,
        quality: int = 75,
        speed: int = 6,
        subsampling: str | None = None,
        save_options: Mapping[str, Any] | None = None,
    ) -> None:
        if type(quality) is not int or not 0 <= quality <= 100:
            raise AvifEncodingError("quality must be an integer between 0 and 100")
        if type(speed) is not int or not 0 <= speed <= 10:
            raise AvifEncodingError("speed must be an integer between 0 and 10")
        if subsampling is not None and subsampling not in _SUBSAMPLING_VALUES:
            raise AvifEncodingError(
                "subsampling must be one of 4:0:0, 4:2:0, 4:2:2 or 4:4:4"
            )
        if save_options is not None:
            if not isinstance(save_options, Mapping):
                raise AvifEncodingError("save_options must be a mapping")
            if any(not isinstance(key, str) for key in save_options):
                raise AvifEncodingError("save_options keys must be strings")
        self.quality = quality
        self.speed = speed
        self.subsampling = subsampling
        self.save_options = dict(save_options or {})

    def encode(self, image: PillowImage) -> EncodedAvifImage:
        """Encode one Pillow image and preserve its source dimensions."""

        pillow = _require_avif_support()
        if not isinstance(image, pillow.Image):
            raise AvifEncodingError("image must be a Pillow Image")
        width, height = image.size
        if width <= 0 or height <= 0:
            raise AvifEncodingError("image dimensions must be positive")

        options: dict[str, Any] = {
            "format": "AVIF",
            "quality": self.quality,
            "speed": self.speed,
            **self.save_options,
        }
        if self.subsampling is not None:
            options["subsampling"] = self.subsampling

        output = BytesIO()
        try:
            image.save(output, **options)
        except (OSError, TypeError, ValueError) as error:
            raise AvifEncodingError(f"could not encode AVIF: {error}") from error
        data = output.getvalue()
        if not data:
            raise AvifEncodingError("AVIF encoder produced no data")
        return EncodedAvifImage(width=width, height=height, data=data)


class AvifDecoder:
    """Decode a complete AVIF stream into a detached Pillow image."""

    def decode(self, encoded: EncodedAvifImage) -> PillowImage:
        if not isinstance(encoded, EncodedAvifImage):
            raise AvifDecodingError("encoded image must be EncodedAvifImage")
        pillow = _require_avif_support()

        try:
            with pillow.open(BytesIO(encoded.data)) as image:
                if image.format != "AVIF":
                    raise AvifDecodingError("encoded data is not an AVIF image")
                image.load()
                decoded = image.copy()
        except AvifDecodingError:
            raise
        except (OSError, SyntaxError, ValueError) as error:
            raise AvifDecodingError(f"could not decode AVIF: {error}") from error

        if decoded.size != (encoded.width, encoded.height):
            raise AvifDecodingError(
                "decoded dimensions do not match the encoded image metadata"
            )
        return decoded


def avif_support_available() -> bool:
    """Return whether the active Pillow installation can read and write AVIF."""

    try:
        _require_avif_support()
    except AvifCodecUnavailableError:
        return False
    return True


def _require_avif_support():
    try:
        from PIL import Image
    except ImportError as error:
        raise AvifCodecUnavailableError(
            "Pillow is required for the AVIF codec"
        ) from error

    if "AVIF" not in Image.OPEN or "AVIF" not in Image.SAVE:
        try:
            import pillow_avif  # noqa: F401
        except (ImportError, OSError) as error:
            raise AvifCodecUnavailableError(
                "AVIF support is unavailable; install the avif extra"
            ) from error

    if "AVIF" not in Image.OPEN or "AVIF" not in Image.SAVE:
        raise AvifCodecUnavailableError(
            "Pillow did not register an AVIF opener and encoder"
        )
    return Image


__all__ = [
    "AvifCodecUnavailableError",
    "AvifDecoder",
    "AvifDecodingError",
    "AvifEncoder",
    "AvifEncodingError",
    "EncodedAvifImage",
    "avif_support_available",
]
