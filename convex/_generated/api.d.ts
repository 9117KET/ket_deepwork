/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as _shared_auth from "../_shared/auth.js";
import type * as _shared_authUsers from "../_shared/authUsers.js";
import type * as _shared_calendarTime from "../_shared/calendarTime.js";
import type * as _shared_challengeDayRule from "../_shared/challengeDayRule.js";
import type * as _shared_challengeGroup from "../_shared/challengeGroup.js";
import type * as _shared_challengeInactivity from "../_shared/challengeInactivity.js";
import type * as _shared_challengeMembers from "../_shared/challengeMembers.js";
import type * as _shared_challengeNudges from "../_shared/challengeNudges.js";
import type * as _shared_challengeReminders from "../_shared/challengeReminders.js";
import type * as _shared_challengeValidators from "../_shared/challengeValidators.js";
import type * as _shared_crypto from "../_shared/crypto.js";
import type * as _shared_emailAddress from "../_shared/emailAddress.js";
import type * as _shared_freeSlot from "../_shared/freeSlot.js";
import type * as _shared_google from "../_shared/google.js";
import type * as _shared_journalAccess from "../_shared/journalAccess.js";
import type * as _shared_journalRules from "../_shared/journalRules.js";
import type * as _shared_passwordHash from "../_shared/passwordHash.js";
import type * as _shared_personalReminders from "../_shared/personalReminders.js";
import type * as _shared_plannerLimits from "../_shared/plannerLimits.js";
import type * as _shared_signUpProfile from "../_shared/signUpProfile.js";
import type * as _shared_taskSync from "../_shared/taskSync.js";
import type * as auth from "../auth.js";
import type * as calendar from "../calendar.js";
import type * as calendarInternal from "../calendarInternal.js";
import type * as challenges from "../challenges.js";
import type * as challengesInternal from "../challengesInternal.js";
import type * as crons from "../crons.js";
import type * as email from "../email.js";
import type * as http from "../http.js";
import type * as journal from "../journal.js";
import type * as journalInternal from "../journalInternal.js";
import type * as journalTranscribe from "../journalTranscribe.js";
import type * as passwordLegacy from "../passwordLegacy.js";
import type * as passwordReset from "../passwordReset.js";
import type * as passwordUpgrade from "../passwordUpgrade.js";
import type * as plannerDays from "../plannerDays.js";
import type * as reminderSettings from "../reminderSettings.js";
import type * as reminders from "../reminders.js";
import type * as tasks from "../tasks.js";
import type * as userSettings from "../userSettings.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  "_shared/auth": typeof _shared_auth;
  "_shared/authUsers": typeof _shared_authUsers;
  "_shared/calendarTime": typeof _shared_calendarTime;
  "_shared/challengeDayRule": typeof _shared_challengeDayRule;
  "_shared/challengeGroup": typeof _shared_challengeGroup;
  "_shared/challengeInactivity": typeof _shared_challengeInactivity;
  "_shared/challengeMembers": typeof _shared_challengeMembers;
  "_shared/challengeNudges": typeof _shared_challengeNudges;
  "_shared/challengeReminders": typeof _shared_challengeReminders;
  "_shared/challengeValidators": typeof _shared_challengeValidators;
  "_shared/crypto": typeof _shared_crypto;
  "_shared/emailAddress": typeof _shared_emailAddress;
  "_shared/freeSlot": typeof _shared_freeSlot;
  "_shared/google": typeof _shared_google;
  "_shared/journalAccess": typeof _shared_journalAccess;
  "_shared/journalRules": typeof _shared_journalRules;
  "_shared/passwordHash": typeof _shared_passwordHash;
  "_shared/personalReminders": typeof _shared_personalReminders;
  "_shared/plannerLimits": typeof _shared_plannerLimits;
  "_shared/signUpProfile": typeof _shared_signUpProfile;
  "_shared/taskSync": typeof _shared_taskSync;
  auth: typeof auth;
  calendar: typeof calendar;
  calendarInternal: typeof calendarInternal;
  challenges: typeof challenges;
  challengesInternal: typeof challengesInternal;
  crons: typeof crons;
  email: typeof email;
  http: typeof http;
  journal: typeof journal;
  journalInternal: typeof journalInternal;
  journalTranscribe: typeof journalTranscribe;
  passwordLegacy: typeof passwordLegacy;
  passwordReset: typeof passwordReset;
  passwordUpgrade: typeof passwordUpgrade;
  plannerDays: typeof plannerDays;
  reminderSettings: typeof reminderSettings;
  reminders: typeof reminders;
  tasks: typeof tasks;
  userSettings: typeof userSettings;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
