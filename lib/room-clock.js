// Calculate remaining time from the authoritative server timestamps
export function remainingSeconds(timestamp, now) {
    return Math.max(0, Math.ceil((Date.parse(timestamp) - now) / 1000));
}
