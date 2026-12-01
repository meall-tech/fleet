import { test } from "node:test";
import assert from "node:assert/strict";
import { observeReply, replyKey } from "../apps/fleet-web-fe/src/client/unread-replies.js";
test("completion lifecycle preserves baseline across busy snapshots and scopes agents", () => {
 const versions = new Map<string, number | undefined>(), unread = new Set<string>();
 const a = replyKey("d", "s", 1), b = replyKey("d", "s", 2);
 observeReply(versions, unread, a, 10); // connecting does not replay old notifications
 observeReply(versions, unread, b, undefined);
 assert.equal(unread.size, 0);
 observeReply(versions, unread, a, undefined); // working/input is not a completion
 observeReply(versions, unread, a, 10); // cancellation must not replay old success
 assert.equal(unread.size, 0);
 observeReply(versions, unread, a, 11);
 assert.deepEqual([...unread], [a]);
 observeReply(versions, unread, b, undefined);
 observeReply(versions, unread, a, 11);
 assert.deepEqual([...unread], [a]); // retained while elsewhere
 unread.delete(a); // viewed
 observeReply(versions, unread, a, 11);
 assert.equal(unread.size, 0);
 observeReply(versions, unread, b, 12);
 assert.deepEqual([...unread], [b]);
 assert.notEqual(a, replyKey("other", "s", 1));
 assert.notEqual(a, replyKey("d", "other", 1));
});
