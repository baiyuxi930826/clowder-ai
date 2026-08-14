export const DEFAULT_CLI_RAW_ARCHIVE_DIR = './data/logs/cli-raw-archive';

export function getCliRawArchiveDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLI_RAW_ARCHIVE_DIR?.trim() || DEFAULT_CLI_RAW_ARCHIVE_DIR;
}
