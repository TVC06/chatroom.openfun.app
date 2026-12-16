export const config = {
  PORT: parseInt(process.env.PORT ?? '3000', 10),
  WS_PATH: process.env.WS_PATH ?? '/ws',
  DATA_DIR: process.env.CHAT_DATA_DIR ?? 'data',
  PUSH_SUBJECT: process.env.PUSH_SUBJECT ?? 'https://kotwebrtc.bsystems.be',
  HISTORY_RETENTION_MS: 7 * 24 * 60 * 60 * 1000,
  ROOM_NAME_PATTERN: /^[a-z0-9-]+$/,
  ROOM_NAME_MAX_LENGTH: 64,
}
