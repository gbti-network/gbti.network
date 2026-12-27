// Shared operations core (SOW-006). The managed abstractions, transport-agnostic: the CMS HTTP API
// (api.mjs) and the MCP tools (mcp-tools.mjs) both call these, so the human UI and a member's agents drive
// the EXACT same content-ops + publish flow. None of this decides privilege: it scopes to the member's own
// folder and forces the gated fields (via content-ops), but the SOW-005 gate remains authoritative.
//
// Errors are typed OperationError(code, ...) so each transport can map a code to its own shape (HTTP status
// or MCP isError). Codes: no-identity | not-authenticated | not-found | bad-request | invalid-content.
//
// This module is the PUBLIC SURFACE. The implementation lives in the operations-*.mjs siblings; this file
// re-exports exactly the names it always exported, so no caller changes. Add a new op to the sibling that
// owns its domain, then re-export it here.

export {
  CLIENT_VERSION,
  OperationError,
  getStatus,
  whoami, // sow-509: resolves the membership before answering
} from './operations-core.mjs';

export {
  listContent,
  listMembersOnly,
  listShares,
  myShares, // sow-304: the member's own shares
  listShareComments,
  AUTHOR_NOTE_TYPES,
  _resetCommentsIndexCache,
  listComments,
  readContent,
  getContentItem,
  validateContent,
} from './operations-read.mjs';

export {
  authorContent,
  saveDraft,
  listDrafts,
  readDraft,
  discardDraft,
  publishDraft,
  decryptMemberAsset,
  agentDraftView, // sow-509: a draft as an agent should read it (never live)
  draftPreviewUrl,
  checkDraft, // sow-511: a draft's conditions, preview link and acceptance
} from './operations-drafts.mjs';

export {
  renameOriginOf,
  renameContent,
  setOwnContentStatus,
  publish,
  describeContentPublish,
  buildIntroCommentFile,
  planMemberFiles,
} from './operations-publish.mjs';

export {
  publishShare,
  publishComment,
  deleteComment,
  getComment,
  editComment,
} from './operations-social.mjs';

export {
  getMemberActivity,
  getMemberEarnings,
  mutateMemberActivity,
  getFollows,
  setFollow,
  ogPreview,
  getSyndicationQueue,
  cancelSyndication,
  approveSyndication,
  getSocialQueue,
  socialQueueAction,
  newsItemDecideOp, // sow-420
  getNewsShareOp, newsShareDoneOp, // sow-171
  getSyndicateNowInfo,
  syndicateNow,
  getNews,
  getNewsSources,
  getFollowedNews, // sow-386
  getBellSeen, markBellSeen, // owner 2026-09-29: the bells' read state, on the account
  getPrefs,
  setPrefs,
  publishNews,
  reflectNewsDiscussion,
  recordNewsOpen,
  getDiscordInvite,
  getDiscordLinkUrl,
  discordUnlink,
  getDiscordLinkStatus,
  getOnboardingStatus,
} from './operations-member.mjs';

export {
  getOverridesRoster,
  getOpenPulls,
  listDiscordChannels,
  listAuthorTargets, // sow-403
  getCouponUsageOp,
  listInvitesOp,
  createInviteOp,
  updateInviteOp,
  listSubmissionsOp, // sow-510: projects makers submitted (superadmin)
  prepareListingOp, // sow-427: a prepared project listing and its invitation link (superadmin)
  refreshCouponUntil,
  triggerAdminOp,
  governanceAdminOp, // sow-213 Phase 2b: governance goes to the Worker, which holds SIGNUP_KV and the moderation log
  listPRs,
  prStatus,
  itemStats, // sow-232: the editor's Live revisions tile
  itemImagesDir,
  stageImage,
} from './operations-admin.mjs';
// sow-494: Community, the polls and topics from our meetings (members; the host ops are superadmin, Worker-checked).
export {
  listCommunityOp, readCommunityEntryOp, answerCommunityPollOp, postCommunityOp, reactCommunityPostOp, editCommunityPostOp,
  deleteCommunityPostOp, createCommunityEntryOp, manageCommunityEntryOp, setCommunityAccessOp, moderateCommunityPostOp,
  tidyCommunityAnswersOp,
} from './operations-community.mjs';
