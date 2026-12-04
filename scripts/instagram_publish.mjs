#!/usr/bin/env node
// Publish a REVIEWED & APPROVED Instagram manifest (image, carousel, or reel)
// using the Facebook Graph API (https://graph.facebook.com/v27.0/).
// Preserves duplicate prevention, approval checks, scheduling, and dry-run preview.

import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const API_BASE = "https://graph.facebook.com/v27.0";
const SITE_ORIGIN = "https://panjabiaagayeoye.com";

function validateSlug(slug) {
  if (!slug || !/^[a-z0-9][a-z0-9-]{2,150}$/.test(slug)) {
    throw new Error(`Invalid Instagram manifest slug: "${slug}"`);
  }
}

async function githubRequest(url, token, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init.headers || {}),
    },
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(`GitHub API failure (${response.status}): ${payload?.message || "Unknown error"}`);
  }
  return payload;
}

async function metaRequest(path, accessToken, params = {}, method = "POST") {
  const form = new URLSearchParams({ ...params, access_token: accessToken });
  const url = `${API_BASE}${path}${method === "GET" ? `?${form.toString()}` : ""}`;
  const response = await fetch(url, method === "POST" ? { method: "POST", body: form } : { method: "GET" });
  const json = await response.json();
  if (!response.ok || json.error) {
    throw new Error(`Meta Graph API error ${response.status}: ${json.error?.message || "Unknown response"}`);
  }
  return json;
}

async function waitForAssets(urls, expectedPrefix) {
  for (const url of urls) {
    if (!url.startsWith(expectedPrefix)) {
      throw new Error(`Asset URL "${url}" must start with "${expectedPrefix}"`);
    }
  }
  for (let attempt = 0; attempt < 30; attempt++) {
    let allReady = true;
    for (const url of urls) {
      try {
        const res = await fetch(url, { method: "HEAD" });
        if (!res.ok) {
          allReady = false;
          break;
        }
      } catch {
        allReady = false;
        break;
      }
    }
    if (allReady) return;
    console.log(`Waiting for Cloudflare-hosted assets, attempt ${attempt + 1}/30...`);
    await new Promise((r) => setTimeout(r, 10000));
  }
  throw new Error("Hosted assets not publicly reachable yet. Nothing published.");
}

async function waitForContainer(containerId, accessToken) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const status = await metaRequest(`/${containerId}`, accessToken, { fields: "status_code" }, "GET");
    if (status.status_code === "FINISHED") return;
    if (status.status_code === "ERROR" || status.status_code === "EXPIRED") {
      throw new Error(`Meta rejected media container (${containerId}): ${status.status_code}`);
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
  throw new Error(`Timed out waiting for media container ${containerId}`);
}

export async function publishManifest(slug, env = process.env) {
  validateSlug(slug);
  const manifestPath = join("public", "instagram", slug, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));

  if (manifest.slug !== slug || manifest.instagram_account !== "5abiaagayeoye") {
    throw new Error(`Unexpected Instagram manifest for "${slug}"`);
  }

  const mediaType = manifest.media_type || "carousel";
  if (!["image", "carousel", "reel"].includes(mediaType)) {
    throw new Error(`Unsupported media_type: "${mediaType}"`);
  }

  const dryRun = env.DRY_RUN === "1";
  const now = new Date();
  if (manifest.scheduled_at && new Date(manifest.scheduled_at) > now) {
    console.log(`[${slug}] Scheduled for ${manifest.scheduled_at} (not due yet). Skipping.`);
    return { skipped: true, reason: "scheduled" };
  }

  if (!dryRun && manifest.approved !== true) {
    console.log(`[${slug}] Manifest is not approved (approved !== true). Skipping.`);
    return { skipped: true, reason: "not_approved" };
  }

  const expectedPrefix = `${SITE_ORIGIN}/instagram/${slug}/`;
  const assetUrls =
    mediaType === "reel"
      ? [manifest.video_url]
      : mediaType === "image"
      ? [manifest.image_url]
      : (manifest.images || []).map((i) => i.url);

  if (mediaType === "carousel" && (assetUrls.length < 2 || assetUrls.length > 10)) {
    throw new Error("Instagram carousel must have 2 to 10 slides");
  }
  if ((mediaType === "image" || mediaType === "reel") && !assetUrls[0]) {
    throw new Error(`Missing ${mediaType === "reel" ? "video_url" : "image_url"} in manifest`);
  }

  console.log(`[${slug}] Type: ${mediaType} | Assets: ${assetUrls.length}`);
  if (dryRun) {
    console.log("DRY RUN ONLY — no post will be published.");
    console.log("Caption:\n" + manifest.caption);
    for (const u of assetUrls) console.log("Asset:", u);
    return { dryRun: true, slug, mediaType };
  }

  const accessToken = env.INSTAGRAM_ACCESS_TOKEN;
  const userId = env.INSTAGRAM_USER_ID;
  const githubToken = env.GITHUB_TOKEN;
  const repo = env.GITHUB_REPOSITORY;
  if (!accessToken || !userId || !githubToken || !repo) {
    throw new Error("Missing INSTAGRAM_ACCESS_TOKEN, INSTAGRAM_USER_ID, GITHUB_TOKEN, or GITHUB_REPOSITORY");
  }

  // 1. Duplicate check: GitHub issue comment ledger
  const marker = `[instagram-published:${slug}]`;
  const issueUrl = `https://api.github.com/repos/${repo}/issues/${manifest.issue_number}`;
  for (let page = 1; page <= 10; page++) {
    const comments = await githubRequest(`${issueUrl}/comments?per_page=100&page=${page}`, githubToken);
    if (comments.some((c) => c.body?.includes(marker))) {
      console.log(`[${slug}] Already published (found ledger comment on issue #${manifest.issue_number}). Skipping.`);
      return { skipped: true, reason: "duplicate_ledger" };
    }
    if (comments.length < 100) break;
  }

  // 2. Duplicate check: recent Instagram posts
  const recent = await metaRequest(`/${userId}/media`, accessToken, { fields: "id,caption", limit: "50" }, "GET");
  const uniqueTag = `Story #${manifest.issue_number}`;
  if (recent.data?.some((p) => p.caption?.includes(uniqueTag) && p.caption?.includes(manifest.title))) {
    console.log(`[${slug}] Matching post already exists on Instagram. Skipping.`);
    return { skipped: true, reason: "duplicate_media" };
  }

  // 3. Ensure Cloudflare-hosted assets are live
  await waitForAssets(assetUrls, expectedPrefix);

  // 4. Create container(s)
  let creationId;
  if (mediaType === "image") {
    const res = await metaRequest(`/${userId}/media`, accessToken, {
      image_url: assetUrls[0],
      caption: manifest.caption,
    });
    creationId = res.id;
  } else if (mediaType === "reel") {
    const res = await metaRequest(`/${userId}/media`, accessToken, {
      media_type: "REELS",
      video_url: assetUrls[0],
      caption: manifest.caption,
      share_to_feed: "true",
    });
    creationId = res.id;
  } else {
    const children = [];
    for (const url of assetUrls) {
      const child = await metaRequest(`/${userId}/media`, accessToken, {
        image_url: url,
        is_carousel_item: "true",
      });
      children.push(child.id);
    }
    const carousel = await metaRequest(`/${userId}/media`, accessToken, {
      media_type: "CAROUSEL",
      children: children.join(","),
      caption: manifest.caption,
    });
    creationId = carousel.id;
  }

  await waitForContainer(creationId, accessToken);

  // 5. Publish
  const published = await metaRequest(`/${userId}/media_publish`, accessToken, { creation_id: creationId });
  console.log(`[${slug}] Published! Media ID: ${published.id}`);

  // 6. Record in GitHub issue ledger
  await githubRequest(`${issueUrl}/comments`, githubToken, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      body: `${marker}\nPublished ${mediaType} to @5abiaagayeoye. Media ID: ${published.id}`,
    }),
  });

  return { published: true, id: published.id, slug, mediaType };
}

async function main() {
  const arg = process.argv[2];
  if (arg && arg !== "--all-approved") {
    await publishManifest(arg);
    return;
  }
  const baseDir = join("public", "instagram");
  let entries = [];
  try {
    entries = await readdir(baseDir, { withFileTypes: true });
  } catch {
    console.log("No public/instagram/ directory found. Nothing to publish.");
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      await publishManifest(entry.name);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("instagram_publish.mjs")) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
