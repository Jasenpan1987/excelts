/**
 * ZIP Module - Browser Entry Point
 *
 * This module re-exports all ZIP utilities with browser-specific implementations.
 * Uses CompressionStream API for compression (Chrome 80+, Firefox 113+, Safari 16.4+)
 */

// Re-export from unified archive module (browser entry)
export * from "../archive/index.browser";
