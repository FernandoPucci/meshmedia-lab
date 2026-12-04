export const CHANNEL_INDEX_MIN = 0;
export const CHANNEL_INDEX_MAX = 0xff;

export function normalizeChannelIndex(value) {
  const normalized = typeof value === "string"
    ? (value.trim() === "" ? null : Number(value))
    : value;

  if (
    !Number.isInteger(normalized)
    || normalized < CHANNEL_INDEX_MIN
    || normalized > CHANNEL_INDEX_MAX
  ) {
    return null;
  }

  return normalized;
}

export function findChannelByIndex(channels, value) {
  const channelIdx = normalizeChannelIndex(value);
  if (channelIdx === null || !Array.isArray(channels)) {
    return null;
  }

  return channels.find(
    (channel) => normalizeChannelIndex(channel?.channelIdx) === channelIdx,
  ) || null;
}
