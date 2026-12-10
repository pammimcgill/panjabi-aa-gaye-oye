# Instagram publishing for @5abiaagayeoye

The **Instagram publishing** GitHub Actions workflow uses Facebook Graph v27.0. Website deploy and event jobs continue to use their existing workflows. Instagram publication is off unless the repository Actions variable `INSTAGRAM_PUBLISH_ENABLED` is exactly `true`.

## Prepare and review

1. Commit public, production-ready JPEG or MP4 assets under `instagram-media/`. GitHub serves the exact bytes from the commit pinned in the manifest. Use lowercase filenames, JPEG files up to 8 MiB, and MP4 files under GitHub's 100 MiB file limit. Verify media encoding and dimensions against [Meta's requirements](https://developers.facebook.com/docs/graph-api/reference/shadow-ig-user/media/).
2. Add a draft manifest named `instagram-posts/<id>.json`. Use a stable ID for the post. An image or reel has one asset. A carousel has 2–10 JPEG images in publication order.

```json
{
  "id": "example-review",
  "type": "image",
  "caption": "Caption and hashtags.",
  "scheduledAt": "2026-12-05T20:00:00.000Z",
  "aiGenerated": true,
  "assets": [{
    "commit": "<40-character commit containing the file>",
    "path": "instagram-media/example/photo.jpg",
    "sha256": "<64-character SHA-256 of file bytes>",
    "altText": "A description of the image."
  }]
}
```

3. Run **preview** with the ID. Open the HTML artifact and review the media, order, caption, AI label, and UTC schedule. A local preview is also available via `node scripts/instagram-workflow.mjs preview <id>`.
4. An authorized repository maintainer runs **approve** on `main`, entering the ID and the exact revision from the preview. This records the approval and never calls Meta. If any draft field changes, run preview and approve again. The queue holds the approved snapshot and will only publish that snapshot.
5. After explicit authorization to enable live operation, set `INSTAGRAM_PUBLISH_ENABLED=true`. **process** can run the oldest due approval on demand. The scheduler uses the same code every 30 minutes, and GitHub may delay scheduled jobs.

The first approval creates the `instagram-publishing-state` branch as necessary. Keep this branch and its state file. It records approval, attempts, Meta container and media IDs, and the permalink when available. Protect it from manual deletion or history rewrites. Assets and draft manifests in this public repository are visible before publication.

## Recover an uncertain attempt

**attempting** and **needs-reconciliation** entries are held. Inspect the Instagram profile and the stored Meta container ID before deciding whether a post can be attempted again. This workflow deliberately does not retry a publish write after a timeout or interruption. If Meta published it, reconcile the state with the verified media ID. Keep the original stable post ID and preserve the audit record. Existing manual Instagram posts are outside the workflow's duplicate ledger, so check the profile before approving historical content.

For accounts with the existing repository secrets `INSTAGRAM_ACCESS_TOKEN` and `INSTAGRAM_USER_ID`, no additional credentials are required. Scheduled and manual approval and processing become available on `main` only after the workflow is merged. Keep the enable variable unset during review and validation.
