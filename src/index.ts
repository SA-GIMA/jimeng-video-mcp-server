#!/usr/bin/env node

/**
 * Jimeng Video 3.0 MCP Server
 * 即梦视频3.0 图生视频（首帧）MCP 服务
 *
 * Provides tools for AI video generation via Volcengine Jimeng Video 3.0 API.
 * Supports image-to-video generation using a first-frame image + text prompt.
 * Output: 720P video, 5s or 10s duration.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { JimengVideoClient } from "./client.js";

// --- Configuration ---
const ACCESS_KEY_ID = process.env.VOLC_ACCESS_KEY_ID ?? "";
const SECRET_ACCESS_KEY = process.env.VOLC_SECRET_ACCESS_KEY ?? "";

if (!ACCESS_KEY_ID || !SECRET_ACCESS_KEY) {
  console.error(
    "Error: VOLC_ACCESS_KEY_ID and VOLC_SECRET_ACCESS_KEY environment variables are required."
  );
  process.exit(1);
}

const client = new JimengVideoClient({
  accessKeyId: ACCESS_KEY_ID,
  secretAccessKey: SECRET_ACCESS_KEY,
});

// --- MCP Server ---
const server = new McpServer({
  name: "jimeng-video-mcp-server",
  version: "1.0.0",
});

// ============================================================
// Tool 1: Submit video generation task
// ============================================================
server.registerTool(
  "jimeng_generate_video",
  {
    title: "Generate Video (Jimeng Video 3.0)",
    description: `Submit a video generation task using Jimeng Video 3.0 (即梦视频3.0).

This is an image-to-video (first frame) model. You provide:
- A first-frame image (URL or base64) as the starting visual
- A text prompt describing the desired motion/action

Output: 720P video, either 5 seconds (121 frames) or 10 seconds (241 frames).

Args:
  - prompt (string, required): Text description of desired video motion/content. Chinese or English. Max ~800 chars.
  - image_url (string, optional): URL of the first-frame image. JPEG/PNG, max 4.7MB, max 4096x4096, min short side 320px, aspect ratio within 3:1.
  - image_base64 (string, optional): Base64-encoded first-frame image. Same constraints as image_url.
  - frames (number, optional): Total frames. 121 = 5 seconds, 241 = 10 seconds. Default: 121 (5s).
  - seed (number, optional): Random seed for reproducibility. Default: -1 (random).

Note: Either image_url or image_base64 must be provided (one of the two).

Returns: task_id for querying results with jimeng_query_video_task.

Examples:
  - prompt="镜头缓缓拉远，花瓣随风飘落" + image_url="https://..." -> 5s video
  - prompt="The camera slowly zooms out as petals fall" + image_url="https://..." + frames=241 -> 10s video`,
    inputSchema: {
      prompt: z
        .string()
        .min(1)
        .max(800)
        .describe("Video generation prompt. Chinese or English. Max 800 chars."),
      image_url: z
        .string()
        .url()
        .optional()
        .describe(
          "First-frame image URL. JPEG/PNG, max 4.7MB, max 4096x4096."
        ),
      image_base64: z
        .string()
        .optional()
        .describe("First-frame image as base64 string. Alternative to image_url."),
      frames: z
        .number()
        .int()
        .refine((v) => v === 121 || v === 241, {
          message: "frames must be 121 (5s) or 241 (10s)",
        })
        .optional()
        .describe("Total frames: 121 for 5s video, 241 for 10s video. Default: 121."),
      seed: z
        .number()
        .int()
        .optional()
        .describe("Random seed. -1 for random. Same seed + same params = same result."),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  async (params) => {
    try {
      // Validate: at least one image input
      if (!params.image_url && !params.image_base64) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: "Error: Either image_url or image_base64 must be provided. This is an image-to-video model — a first-frame image is required.",
            },
          ],
        };
      }

      const result = await client.submitTask({
        prompt: params.prompt,
        imageUrl: params.image_url,
        imageBase64: params.image_base64,
        frames: params.frames,
        seed: params.seed,
      });

      if (result.code !== 10000 || !result.data) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Video generation task submission failed.\nCode: ${result.code}\nMessage: ${result.message}\nRequest ID: ${result.request_id}`,
            },
          ],
        };
      }

      const duration = params.frames === 241 ? "10s" : "5s";
      return {
        content: [
          {
            type: "text" as const,
            text: `Video generation task submitted successfully!\n\nTask ID: ${result.data.task_id}\nDuration: ${duration}\nRequest ID: ${result.request_id}\n\nUse jimeng_query_video_task with this task_id to check the result.\nVideo generation typically takes 1-3 minutes.`,
          },
        ],
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        isError: true,
        content: [
          { type: "text" as const, text: `Error submitting video task: ${message}` },
        ],
      };
    }
  }
);

// ============================================================
// Tool 2: Query video task status
// ============================================================
server.registerTool(
  "jimeng_query_video_task",
  {
    title: "Query Video Task (Jimeng Video 3.0)",
    description: `Query the status and result of a Jimeng Video 3.0 generation task.

Use after calling jimeng_generate_video to get the generated video.
Video generation typically takes 1-3 minutes. If status is "in_queue" or "generating",
wait and query again.

Args:
  - task_id (string, required): The task ID returned by jimeng_generate_video.

Returns:
  - status: in_queue | generating | done | not_found | expired
  - video_url: Generated video URL (when done, valid for 1 hour only!)

Important: Video URLs expire after 1 hour. Download promptly.`,
    inputSchema: {
      task_id: z
        .string()
        .min(1)
        .describe("Task ID from jimeng_generate_video"),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  async (params) => {
    try {
      const result = await client.queryTask(params.task_id);

      if (result.code !== 10000) {
        if (result.data && result.data.status !== "done") {
          return {
            content: [
              {
                type: "text" as const,
                text: `Task status: ${result.data.status}\n\nThe video is still being generated. Please wait 30-60 seconds and query again.`,
              },
            ],
          };
        }
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Query failed.\nCode: ${result.code}\nMessage: ${result.message}\nRequest ID: ${result.request_id}`,
            },
          ],
        };
      }

      if (!result.data) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `No data returned. Request ID: ${result.request_id}`,
            },
          ],
        };
      }

      const { status, video_url } = result.data;

      if (status === "done") {
        if (video_url) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Video generation complete!\n\nVideo URL: ${video_url}\n\n⚠️ This URL is valid for 1 hour only. Please download it promptly.`,
              },
            ],
          };
        }
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Task completed but no video URL returned. This may indicate a content review failure.\nCode: ${result.code}\nMessage: ${result.message}`,
            },
          ],
        };
      }

      if (status === "not_found" || status === "expired") {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Task ${status}. The task may have expired (12h) or does not exist. Please submit a new task.`,
            },
          ],
        };
      }

      // in_queue or generating
      return {
        content: [
          {
            type: "text" as const,
            text: `Task status: ${status}\n\nThe video is still being generated. Please wait 30-60 seconds and query again.\nVideo generation typically takes 1-3 minutes.`,
          },
        ],
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        isError: true,
        content: [
          { type: "text" as const, text: `Error querying video task: ${message}` },
        ],
      };
    }
  }
);

// ============================================================
// Tool 3: Generate video and wait for result
// ============================================================
server.registerTool(
  "jimeng_generate_video_and_wait",
  {
    title: "Generate Video and Wait (Jimeng Video 3.0)",
    description: `Generate a video using Jimeng Video 3.0 and automatically poll until complete.

Convenience tool that combines jimeng_generate_video + jimeng_query_video_task.
Submits the task and polls for the result, returning the video URL when done.

All parameters are the same as jimeng_generate_video.
Timeout: ~5 minutes (video generation is slower than image generation).
Polling interval: 10 seconds.

Args:
  - prompt (string, required): Video motion/content description (Chinese or English, max 800 chars)
  - image_url (string, optional): First-frame image URL (JPEG/PNG)
  - image_base64 (string, optional): First-frame image as base64
  - frames (number, optional): 121 for 5s, 241 for 10s. Default: 121
  - seed (number, optional): Random seed. Default: -1

Note: Either image_url or image_base64 is required.

Returns: Video URL (valid 1 hour) or error message.`,
    inputSchema: {
      prompt: z.string().min(1).max(800).describe("Video generation prompt"),
      image_url: z
        .string()
        .url()
        .optional()
        .describe("First-frame image URL"),
      image_base64: z
        .string()
        .optional()
        .describe("First-frame image base64"),
      frames: z
        .number()
        .int()
        .refine((v) => v === 121 || v === 241, {
          message: "frames must be 121 (5s) or 241 (10s)",
        })
        .optional()
        .describe("121 for 5s, 241 for 10s"),
      seed: z.number().int().optional().describe("Random seed"),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  async (params) => {
    try {
      // Validate image input
      if (!params.image_url && !params.image_base64) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: "Error: Either image_url or image_base64 must be provided. This is an image-to-video model.",
            },
          ],
        };
      }

      // Step 1: Submit task
      const submitResult = await client.submitTask({
        prompt: params.prompt,
        imageUrl: params.image_url,
        imageBase64: params.image_base64,
        frames: params.frames,
        seed: params.seed,
      });

      if (submitResult.code !== 10000 || !submitResult.data) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Task submission failed.\nCode: ${submitResult.code}\nMessage: ${submitResult.message}\nRequest ID: ${submitResult.request_id}`,
            },
          ],
        };
      }

      const taskId = submitResult.data.task_id;

      // Step 2: Poll for result
      // Video generation is slower — poll up to 5 minutes, every 10 seconds
      const maxAttempts = 30; // 30 * 10s = 300s = 5 minutes
      const pollInterval = 10_000; // 10 seconds

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, pollInterval));

        const queryResult = await client.queryTask(taskId);

        if (queryResult.code === 10000 && queryResult.data) {
          const { status, video_url } = queryResult.data;

          if (status === "done") {
            if (video_url) {
              return {
                content: [
                  {
                    type: "text" as const,
                    text: `Video generation complete!\n\nVideo URL: ${video_url}\n\n⚠️ This URL is valid for 1 hour only. Please download it promptly.\n\nTask ID: ${taskId}`,
                  },
                ],
              };
            }
            return {
              isError: true,
              content: [
                {
                  type: "text" as const,
                  text: `Task completed but no video URL. Possible content review failure.\nCode: ${queryResult.code}\nMessage: ${queryResult.message}`,
                },
              ],
            };
          }

          if (status === "not_found" || status === "expired") {
            return {
              isError: true,
              content: [
                {
                  type: "text" as const,
                  text: `Task ${status}. Request ID: ${queryResult.request_id}`,
                },
              ],
            };
          }
          // Still processing — continue polling
        } else if (queryResult.code !== 10000) {
          // Check if it's a real error vs still processing
          if (
            queryResult.data?.status !== "in_queue" &&
            queryResult.data?.status !== "generating"
          ) {
            return {
              isError: true,
              content: [
                {
                  type: "text" as const,
                  text: `Error during polling.\nCode: ${queryResult.code}\nMessage: ${queryResult.message}\nRequest ID: ${queryResult.request_id}`,
                },
              ],
            };
          }
        }
      }

      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: `Video generation timed out after ~5 minutes.\nTask ID: ${taskId}\n\nYou can still query the result later with jimeng_query_video_task.`,
          },
        ],
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        isError: true,
        content: [
          { type: "text" as const, text: `Error: ${message}` },
        ],
      };
    }
  }
);

// --- Start Server ---
async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Jimeng Video MCP Server running on stdio");
}

main().catch((error) => {
  console.error("Server error:", error);
  process.exit(1);
});
