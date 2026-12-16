const PYODIDE_VERSION = "0.27.2";
const PYODIDE_MODULE_URL =
  `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/pyodide.mjs`;
const PYODIDE_INDEX_URL =
  `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

export const PYTHON_FILES = [
  "__init__.py",
  "media.py",
  "application/__init__.py",
  "application/render.py",
  "application/avif_tiled.py",
  "application/pipeline.py",
  "application/source.py",
  "codec/__init__.py",
  "codec/decoder.py",
  "codec/encoder.py",
  "codec/avif.py",
  "codec/rgb332.py",
  "codec/rle.py",
  "codec/tiles.py",
  "fec/__init__.py",
  "fec/contract.py",
  "fec/reed_solomon.py",
  "fec/transmission.py",
  "protocol/__init__.py",
  "protocol/crc.py",
  "protocol/descriptor.py",
  "protocol/fec.py",
  "protocol/fragmenter.py",
  "protocol/packet.py",
  "protocol/reassembler.py",
  "protocol/tiled.py",
  "protocol/avif_tiled.py",
  "simulation/__init__.py",
  "simulation/channel.py",
  "transport/__init__.py",
  "transport/adapter.py",
  "transport/receiver.py",
  "transport/transmitter.py",
  "transport/udp.py",
];

const PYTHON_BRIDGE = `
import json

from meshmedia_lab.codec import (
    EncodedImage,
    EncodedRgb332Image,
    ImageDecoder,
    ImageEncoder,
    Rgb332Decoder,
    Rgb332Encoder,
)
from meshmedia_lab.media import CODEC_AVIF, ImageMetadata
from meshmedia_lab.protocol import (
    Fragmenter,
    Packet,
    Reassembler,
    TileReassembler,
    TileByteReassembler,
    TileBytePacketizer,
    EncodedTileBytes,
    packetize_tiles,
    parse_tile_records,
)
from meshmedia_lab.codec.tiles import split_image_tiles
from meshmedia_lab.codec.rle import rle_encode
from meshmedia_lab.protocol.descriptor import (
    DESCRIPTOR_PREFIX_SIZE,
    TransmissionDescriptor,
    expected_encoded_length,
)


def _metadata_dict(metadata):
    return {
        "version": metadata.version,
        "media_type": metadata.media_type,
        "codec": metadata.codec,
        "width": metadata.width,
        "height": metadata.height,
        "levels": metadata.levels,
    }


def _image_dict(pixels):
    return [list(row) for row in pixels]


def _decode_image(metadata, encoded_data):
    if metadata.codec == 1:
        encoded = EncodedImage(
            width=metadata.width,
            height=metadata.height,
            levels=metadata.levels,
            data=encoded_data,
        )
        return _image_dict(ImageDecoder().decode(encoded))
    if metadata.codec == 2:
        encoded = EncodedRgb332Image(
            width=metadata.width,
            height=metadata.height,
            data=encoded_data,
        )
        return _image_dict(Rgb332Decoder().decode(encoded))
    raise ValueError("codec recebido não suportado")


def browser_prepare(request_json):
    request = json.loads(request_json)
    pixels = request["pixels"]
    codec = request["codec"]
    width = int(request["width"])
    height = int(request["height"])
    levels = int(request["levels"])
    payload = int(request["payload"])
    image_id = int(request["image_id"])
    transmission_mode = request["transmission_mode"]

    if codec == "grayscale":
        encoder = ImageEncoder(width=width, height=height, levels=levels)
        decoder = ImageDecoder()
    elif codec == "rgb332":
        encoder = Rgb332Encoder(width=width, height=height)
        decoder = Rgb332Decoder()
    else:
        raise ValueError("codec desconhecido")

    encoded = encoder.encode(pixels)
    descriptor = (
        TransmissionDescriptor(
            metadata=encoded.metadata,
            encoded_length=len(encoded.data),
        )
        if transmission_mode == "descriptor"
        else None
    )
    tiled = transmission_mode == "tiled"
    if tiled:
        tiles = split_image_tiles(
            encoded.data,
            width=encoded.metadata.width,
            height=encoded.metadata.height,
            codec=encoded.metadata.codec,
            levels=encoded.metadata.levels,
        )
        packets = packetize_tiles(
            tiles,
            image_id=image_id,
            metadata=encoded.metadata,
            max_payload_size=payload,
        )
        transmitted_image_bytes = sum(len(tile.data) for tile in tiles)
        tile_rle_length = sum(len(rle_encode(tile.data)) for tile in tiles)
        tile_fragment_counts = {}
        for packet in packets:
            payload_bytes = packet.payload
            if packet.fragment_number == 0:
                _, payload_bytes = TransmissionDescriptor.from_payload(payload_bytes)
            for record in parse_tile_records(payload_bytes):
                tile_fragment_counts[record.tile_index] = (
                    tile_fragment_counts.get(record.tile_index, 0) + 1
                )
        compression_bytes = tile_rle_length
    else:
        packets = Fragmenter(max_payload_size=payload).fragment(
            encoded.data,
            image_id=image_id,
            metadata=encoded.metadata,
            descriptor=descriptor,
        )
        tiles = ()
        compression_bytes = len(encoded.data)
        transmitted_image_bytes = len(encoded.data)
        tile_fragment_counts = {}

    if codec == "grayscale":
        encoded_image = EncodedImage(
            width=encoded.width,
            height=encoded.height,
            levels=encoded.levels,
            data=encoded.data,
        )
    else:
        encoded_image = EncodedRgb332Image(
            width=encoded.width,
            height=encoded.height,
            data=encoded.data,
        )

    reconstructed = decoder.decode(encoded_image)
    raw_packets = [list(packet.to_bytes()) for packet in packets]
    packet_bytes = sum(len(packet) for packet in raw_packets)
    return json.dumps(
        {
            "image_id": image_id,
            "codec": codec,
            "metadata": _metadata_dict(encoded.metadata),
            "encoded_length": len(encoded.data),
            "transmitted_image_bytes": transmitted_image_bytes,
            "compressed_length": compression_bytes,
            "packet_count": len(raw_packets),
            "packet_bytes": packet_bytes,
            "payload_limit": payload,
            "overhead_bytes": packet_bytes - compression_bytes,
            "average_payload_occupancy_percent": (
                100 * compression_bytes / (len(raw_packets) * payload)
                if raw_packets else 0
            ),
            "tiled": tiled,
            "tile_count": len(tiles),
            "fragments_per_tile": tile_fragment_counts,
            "packets": raw_packets,
            "preview_pixels": _image_dict(reconstructed),
        }
    )


def browser_prepare_encoded(request_json):
    request = json.loads(request_json)
    if request["codec"] != "avif":
        raise ValueError("browser_prepare_encoded exige codec AVIF")
    if request["transmission_mode"] != "legacy":
        raise ValueError("AVIF no navegador usa somente o modo legacy")

    metadata = ImageMetadata(
        width=int(request["width"]),
        height=int(request["height"]),
        levels=0,
        codec=CODEC_AVIF,
    )
    encoded_data = bytes(request["encoded_bytes"])
    packets = Fragmenter(max_payload_size=int(request["payload"])).fragment(
        encoded_data,
        image_id=int(request["image_id"]),
        metadata=metadata,
    )
    raw_packets = [list(packet.to_bytes()) for packet in packets]
    packet_bytes = sum(len(packet) for packet in raw_packets)
    return json.dumps(
        {
            "image_id": int(request["image_id"]),
            "codec": "avif",
            "metadata": _metadata_dict(metadata),
            "encoded_length": len(encoded_data),
            "transmitted_image_bytes": len(encoded_data),
            "compressed_length": len(encoded_data),
            "packet_count": len(raw_packets),
            "packet_bytes": packet_bytes,
            "payload_limit": int(request["payload"]),
            "overhead_bytes": packet_bytes - len(encoded_data),
            "average_payload_occupancy_percent": (
                100 * len(encoded_data) / (len(raw_packets) * int(request["payload"]))
                if raw_packets else 0
            ),
            "tiled": False,
            "tile_count": 0,
            "fragments_per_tile": {},
            "packets": raw_packets,
            "preview_pixels": None,
            "browser_encoded": True,
        }
    )


def browser_prepare_avif_tiled(request_json):
    request = json.loads(request_json)
    if request["codec"] != "avif" or request["transmission_mode"] != "avif-tiled":
        raise ValueError("AVIF Tiled v3 requer codec AVIF e modo avif-tiled")
    width = int(request["width"])
    height = int(request["height"])
    tile_width = int(request["tile_width"])
    tile_height = int(request["tile_height"])
    metadata = ImageMetadata(width, height, 0, codec=CODEC_AVIF)
    tiles = tuple(
        EncodedTileBytes(int(tile["tile_index"]), bytes(tile["bytes"]))
        for tile in request["tiles"]
    )
    descriptor = TransmissionDescriptor(
        metadata=metadata,
        encoded_length=sum(len(tile.data) for tile in tiles),
        version=3,
        compression_id=0,
        codec_parameters=bytes((
            1,
            int(request["quality"]),
            int(request["speed"]),
            int(request["subsampling_id"]),
        )),
        tile_width=tile_width,
        tile_height=tile_height,
        tile_columns=(width + tile_width - 1) // tile_width,
        tile_rows=(height + tile_height - 1) // tile_height,
    )
    packets = TileBytePacketizer(int(request["payload"])).packetize(
        tiles,
        image_id=int(request["image_id"]),
        metadata=metadata,
        descriptor=descriptor,
    )
    raw_packets = [list(packet.to_bytes()) for packet in packets]
    return json.dumps({
        "image_id": int(request["image_id"]),
        "codec": "avif",
        "metadata": _metadata_dict(metadata),
        "encoded_length": descriptor.encoded_length,
        "transmitted_image_bytes": descriptor.encoded_length,
        "compressed_length": descriptor.encoded_length,
        "packet_count": len(raw_packets),
        "packet_bytes": sum(len(packet) for packet in raw_packets),
        "payload_limit": int(request["payload"]),
        "overhead_bytes": sum(len(packet) for packet in raw_packets)
        - descriptor.encoded_length,
        "average_payload_occupancy_percent": (
            100 * descriptor.encoded_length
            / (len(raw_packets) * int(request["payload"]))
            if raw_packets else 0
        ),
        "tiled": True,
        "tiled_version": 3,
        "tile_count": len(tiles),
        "packets": raw_packets,
        "preview_pixels": None,
    })


def browser_inspect_packet(packet_json):
    packet = Packet.from_bytes(bytes(json.loads(packet_json)))
    result = {
            "image_id": packet.image_id,
            "fragment_number": packet.fragment_number,
            "total_fragments": packet.total_fragments,
            "flags": packet.flags,
            "payload_length": len(packet.payload),
            "metadata": _metadata_dict(packet.metadata),
    }
    payload = packet.payload
    descriptor_version = None
    if packet.fragment_number == 0 and payload[:2] == b"TD":
        descriptor, payload = TransmissionDescriptor.from_payload(payload)
        descriptor_version = descriptor.version
    try:
        result["tile_records"] = len(parse_tile_records(payload))
        result["tiled"] = descriptor_version in (2, 3) or packet.fragment_number != 0
        result["descriptor_version"] = descriptor_version
    except Exception:
        result["tile_records"] = 0
        result["tiled"] = False
    return json.dumps(result)


def _browser_decode_tiled_packets(raw_packets):
    reassembler = TileReassembler()
    valid_fragments = set()
    invalid_packets = []
    canvas = None
    metadata = None
    for raw_packet in raw_packets:
        try:
            packet = Packet.from_bytes(bytes(raw_packet))
            metadata = metadata or packet.metadata
            valid_fragments.add(packet.fragment_number)
            decoded = reassembler.add(packet)
            ready = ([] if decoded is None else [decoded]) + list(
                reassembler.drain_ready()
            )
            if canvas is None:
                canvas = [
                    [0] * packet.metadata.width
                    for _ in range(packet.metadata.height)
                ]
            for tile in ready:
                for row, values in enumerate(tile.pixels):
                    y = tile.tile.y + row
                    canvas[y][tile.tile.x:tile.tile.x + tile.tile.width] = values
        except Exception as error:
            invalid_packets.append(str(error))
    expected_tiles = (
        reassembler.descriptor.tile_columns * reassembler.descriptor.tile_rows
        if reassembler.descriptor is not None else None
    )
    complete = expected_tiles is not None and len(reassembler.completed_tiles) == expected_tiles
    return {
        "complete": complete,
        "tiled": True,
        "rejected": reassembler.rejected,
        "received_fragments": len(valid_fragments),
        "missing_fragments": [
            number for number in range(reassembler._total or 0)
            if number not in valid_fragments
        ],
        "completed_tiles": list(reassembler.completed_tiles),
        "tile_count": expected_tiles,
        "missing_tiles": (
            [index for index in range(expected_tiles)
             if index not in reassembler.completed_tiles]
            if expected_tiles is not None else []
        ),
        "invalid_packets": invalid_packets,
        "metadata": _metadata_dict(metadata) if metadata is not None else None,
        "pixels": (
            [list(row) for row in canvas]
            if canvas is not None else None
        ),
    }


def _browser_decode_avif_tiled_packets(raw_packets):
    reassembler = TileByteReassembler()
    valid_fragments = set()
    invalid_packets = []
    metadata = None
    encoded_tiles = []
    for raw_packet in raw_packets:
        try:
            packet = Packet.from_bytes(bytes(raw_packet))
            metadata = metadata or packet.metadata
            valid_fragments.add(packet.fragment_number)
            decoded = reassembler.add(packet)
            ready = ([] if decoded is None else [decoded]) + list(
                reassembler.drain_ready()
            )
            encoded_tiles.extend({
                "tile_index": tile.tile_index,
                "x": tile.x,
                "y": tile.y,
                "width": tile.width,
                "height": tile.height,
                "encoded_bytes": list(tile.data),
            } for tile in ready)
        except Exception as error:
            invalid_packets.append(str(error))
    expected_tiles = (
        reassembler.descriptor.tile_columns * reassembler.descriptor.tile_rows
        if reassembler.descriptor is not None else None
    )
    return {
        "complete": reassembler.is_complete,
        "tiled": True,
        "tiled_version": 3,
        "rejected": reassembler.rejected,
        "received_fragments": len(valid_fragments),
        "missing_fragments": [
            number for number in range(reassembler._total_fragments or 0)
            if number not in valid_fragments
        ],
        "completed_tiles": list(reassembler.completed_tiles),
        "tile_count": expected_tiles,
        "missing_tiles": list(reassembler.missing_tiles),
        "invalid_packets": invalid_packets,
        "metadata": _metadata_dict(metadata) if metadata is not None else None,
        "encoded_tiles": encoded_tiles,
        "pixels": None,
    }


def browser_decode_packets(packets_json):
    raw_packets = json.loads(packets_json)
    for raw_packet in raw_packets:
        try:
            candidate = Packet.from_bytes(bytes(raw_packet))
            if candidate.flags & 0x04 and candidate.payload[:2] == b"TD":
                descriptor, _ = TransmissionDescriptor.from_payload(candidate.payload)
                if descriptor.version == 2:
                    return json.dumps(_browser_decode_tiled_packets(raw_packets))
                if descriptor.version == 3:
                    return json.dumps(
                        _browser_decode_avif_tiled_packets(raw_packets)
                    )
        except Exception:
            continue
    reassembler = Reassembler()
    valid_fragment_numbers = set()
    invalid_packets = []

    for raw_packet in raw_packets:
        try:
            packet = Packet.from_bytes(bytes(raw_packet))
            reassembler.add(packet)
            valid_fragment_numbers.add(packet.fragment_number)
        except Exception as error:
            invalid_packets.append(str(error))

    metadata = reassembler.metadata
    result = {
        "complete": reassembler.is_complete,
        "rejected": reassembler.rejected,
        "received_fragments": len(valid_fragment_numbers),
        "missing_fragments": list(reassembler.missing_fragments),
        "invalid_packets": invalid_packets,
        "metadata": _metadata_dict(metadata) if metadata is not None else None,
        "pixels": None,
    }

    if not reassembler.is_complete:
        return json.dumps(result)

    encoded_data = reassembler.assemble()
    if metadata.codec == CODEC_AVIF:
        result["encoded_bytes"] = list(encoded_data)
        return json.dumps(result)
    result["pixels"] = _decode_image(metadata, encoded_data)
    return json.dumps(result)


def browser_decode_partial_packets(packets_json):
    raw_packets = json.loads(packets_json)
    for raw_packet in raw_packets:
        try:
            candidate = Packet.from_bytes(bytes(raw_packet))
            if candidate.flags & 0x04 and candidate.payload[:2] == b"TD":
                descriptor, _ = TransmissionDescriptor.from_payload(candidate.payload)
                if descriptor.version == 2:
                    result = _browser_decode_tiled_packets(raw_packets)
                    result["partial"] = not result["complete"]
                    result["reason"] = None
                    return json.dumps(result)
                if descriptor.version == 3:
                    result = _browser_decode_avif_tiled_packets(raw_packets)
                    result["partial"] = not result["complete"]
                    result["reason"] = (
                        None if result["encoded_tiles"]
                        else "nenhum tile AVIF completo disponível"
                    )
                    return json.dumps(result)
        except Exception:
            continue
    packets = {}
    metadata = None
    image_id = None
    total_fragments = None
    invalid_packets = []

    for raw_packet in raw_packets:
        try:
            packet = Packet.from_bytes(bytes(raw_packet))
            if metadata is None:
                metadata = packet.metadata
                image_id = packet.image_id
                total_fragments = packet.total_fragments
            if (
                packet.image_id != image_id
                or packet.total_fragments != total_fragments
                or packet.metadata != metadata
            ):
                raise ValueError("packet belongs to another image session")
            packets[packet.fragment_number] = packet
        except Exception as error:
            invalid_packets.append(str(error))

    result = {
        "partial": False,
        "received_fragments": len(packets),
        "missing_fragments": (
            [
                number
                for number in range(total_fragments or 0)
                if number not in packets
            ]
            if total_fragments is not None
            else []
        ),
        "invalid_packets": invalid_packets,
        "metadata": _metadata_dict(metadata) if metadata is not None else None,
        "pixels": None,
        "reason": None,
    }
    if metadata is None or total_fragments is None:
        result["reason"] = "nenhum pacote válido disponível"
        return json.dumps(result)
    if metadata.codec == CODEC_AVIF:
        result["reason"] = "prévia parcial AVIF indisponível"
        return json.dumps(result)

    full_fragment_lengths = [
        len(packet.payload)
        for number, packet in packets.items()
        if number < total_fragments - 1
    ]
    if not full_fragment_lengths:
        result["reason"] = "não foi possível inferir o tamanho do fragmento"
        return json.dumps(result)

    fragment_size = max(full_fragment_lengths)
    encoded_length = expected_encoded_length(metadata)
    encoded_data = bytearray(encoded_length)
    inline_descriptor = any(packet.flags & 0x04 for packet in packets.values())

    for number, packet in packets.items():
        payload = packet.payload
        if inline_descriptor and number == 0:
            _, payload = TransmissionDescriptor.from_payload(payload)
            offset = 0
        elif inline_descriptor:
            offset = number * fragment_size - DESCRIPTOR_PREFIX_SIZE
        else:
            offset = number * fragment_size

        if offset < 0 or offset >= encoded_length:
            continue
        end = min(encoded_length, offset + len(payload))
        encoded_data[offset:end] = payload[: end - offset]

    result["partial"] = bool(result["missing_fragments"])
    result["pixels"] = _decode_image(metadata, bytes(encoded_data))
    return json.dumps(result)
`;

let runtimePromise = null;

async function findPythonSourceBase() {
  const candidates = [
    new URL("../../src/meshmedia_lab/", import.meta.url),
    new URL("./meshmedia_lab/", import.meta.url),
  ];

  for (const candidate of candidates) {
    const mediaResponse = await fetch(new URL("media.py", candidate));
    const descriptorResponse = await fetch(
      new URL("protocol/descriptor.py", candidate),
    );
    const tiledResponse = await fetch(
      new URL("protocol/tiled.py", candidate),
    );
    const avifTiledResponse = await fetch(
      new URL("protocol/avif_tiled.py", candidate),
    );
    if (
      mediaResponse.ok
      && descriptorResponse.ok
      && tiledResponse.ok
      && avifTiledResponse.ok
      && (await descriptorResponse.text()).includes("COMPRESSION_RLE")
      && (await tiledResponse.text()).includes("TILE_VERSION = 2")
    ) {
      return candidate;
    }
  }

  throw new Error(
    "Código Python do codec não encontrado. Sirva o repositório pela raiz ou gere os assets da WebApp.",
  );
}

async function loadRuntime(onStatus = () => {}) {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      onStatus("Carregando Pyodide…");
      const { loadPyodide } = await import(PYODIDE_MODULE_URL);
      const pyodide = await loadPyodide({ indexURL: PYODIDE_INDEX_URL });

      onStatus("Carregando codec Python e protocolo MM1…");
      const sourceBase = await findPythonSourceBase();
      const sourceRoot = "/home/pyodide/meshmedia_lab_source";
      pyodide.FS.mkdirTree(sourceRoot);

      for (const relativePath of PYTHON_FILES) {
        const response = await fetch(new URL(relativePath, sourceBase));
        if (!response.ok) {
          throw new Error(`Não foi possível carregar o módulo Python ${relativePath}.`);
        }
        const targetPath = `${sourceRoot}/meshmedia_lab/${relativePath}`;
        const parentPath = targetPath.slice(0, targetPath.lastIndexOf("/"));
        pyodide.FS.mkdirTree(parentPath);
        pyodide.FS.writeFile(targetPath, await response.text());
      }

      pyodide.runPython(
        `import sys\nsys.path.insert(0, ${JSON.stringify(sourceRoot)})`,
      );
      await pyodide.runPythonAsync(PYTHON_BRIDGE);
      onStatus("Codec Python pronto.");
      return pyodide;
    })().catch((error) => {
      runtimePromise = null;
      throw error;
    });
  }

  return runtimePromise;
}

async function callPython(functionName, request, onStatus) {
  const pyodide = await loadRuntime(onStatus);
  pyodide.globals.set("browser_request_json", JSON.stringify(request));
  const result = pyodide.runPython(
    `${functionName}(browser_request_json)`,
  );
  return JSON.parse(result);
}

export async function prepareTransmission(request, onStatus) {
  return callPython("browser_prepare", request, onStatus);
}

export async function prepareEncodedTransmission(request, onStatus) {
  return callPython("browser_prepare_encoded", request, onStatus);
}

export async function prepareAvifTiledTransmission(request, onStatus) {
  return callPython("browser_prepare_avif_tiled", request, onStatus);
}
export async function inspectPacket(packet, onStatus) {
  return callPython("browser_inspect_packet", packet, onStatus);
}

export async function decodePackets(packets, onStatus) {
  return callPython("browser_decode_packets", packets, onStatus);
}

export async function decodePartialPackets(packets, onStatus) {
  return callPython("browser_decode_partial_packets", packets, onStatus);
}

export const PYODIDE_VERSION_USED = PYODIDE_VERSION;
