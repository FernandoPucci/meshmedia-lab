const PYODIDE_VERSION = "0.27.2";
const PYODIDE_MODULE_URL =
  `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/pyodide.mjs`;
const PYODIDE_INDEX_URL =
  `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

const PYTHON_FILES = [
  "__init__.py",
  "media.py",
  "application/__init__.py",
  "application/pipeline.py",
  "application/source.py",
  "codec/__init__.py",
  "codec/decoder.py",
  "codec/encoder.py",
  "codec/rgb332.py",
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
from meshmedia_lab.protocol import Fragmenter, Packet, Reassembler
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
    packets = Fragmenter(max_payload_size=payload).fragment(
        encoded.data,
        image_id=image_id,
        metadata=encoded.metadata,
        descriptor=descriptor,
    )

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
            "packet_count": len(raw_packets),
            "packet_bytes": packet_bytes,
            "packets": raw_packets,
            "preview_pixels": _image_dict(reconstructed),
        }
    )


def browser_inspect_packet(packet_json):
    packet = Packet.from_bytes(bytes(json.loads(packet_json)))
    return json.dumps(
        {
            "image_id": packet.image_id,
            "fragment_number": packet.fragment_number,
            "total_fragments": packet.total_fragments,
            "flags": packet.flags,
            "payload_length": len(packet.payload),
            "metadata": _metadata_dict(packet.metadata),
        }
    )


def browser_decode_packets(packets_json):
    raw_packets = json.loads(packets_json)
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
    result["pixels"] = _decode_image(metadata, encoded_data)
    return json.dumps(result)


def browser_decode_partial_packets(packets_json):
    raw_packets = json.loads(packets_json)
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
    new URL("./meshmedia_lab/", import.meta.url),
    new URL("../../src/meshmedia_lab/", import.meta.url),
  ];

  for (const candidate of candidates) {
    const response = await fetch(new URL("media.py", candidate));
    if (response.ok) {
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
