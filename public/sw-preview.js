var DividimosPushPreview = (function(exports) {
	Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
	//#region src/lib/e2ee/errors.ts
	var E2eeError = class extends Error {
		constructor(code, message) {
			super(message);
			this.name = "E2eeError";
			this.code = code;
		}
	};
	//#endregion
	//#region src/lib/e2ee/bytes.ts
	var TAG_STRING = 1;
	var TAG_INT = 2;
	var TAG_BYTES = 3;
	function utf8(text) {
		return new TextEncoder().encode(text);
	}
	var utf8Decoder = new TextDecoder("utf-8", { fatal: true });
	function fromUtf8(bytes) {
		try {
			return utf8Decoder.decode(bytes);
		} catch {
			throw new E2eeError("malformed", "field is not valid utf-8");
		}
	}
	function concatBytes(...parts) {
		let length = 0;
		for (const part of parts) length += part.length;
		const out = new Uint8Array(length);
		let offset = 0;
		for (const part of parts) {
			out.set(part, offset);
			offset += part.length;
		}
		return out;
	}
	function fromBase64Url(text) {
		if (!/^[A-Za-z0-9_-]*={0,2}$/.test(text) || text.length % 4 === 1) throw new E2eeError("malformed", "invalid base64url");
		let base64 = text.replaceAll("-", "+").replaceAll("_", "/");
		if (base64.length % 4 !== 0) base64 += "=".repeat(4 - base64.length % 4);
		try {
			const binary = atob(base64);
			const out = new Uint8Array(binary.length);
			for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
			return out;
		} catch {
			throw new E2eeError("malformed", "invalid base64url");
		}
	}
	function u32be(value) {
		const out = new Uint8Array(4);
		out[0] = value >>> 24 & 255;
		out[1] = value >>> 16 & 255;
		out[2] = value >>> 8 & 255;
		out[3] = value & 255;
		return out;
	}
	function u64be(value) {
		const out = new Uint8Array(8);
		const hi = Math.floor(value / 4294967296);
		const lo = value % 4294967296;
		out[0] = hi >>> 24 & 255;
		out[1] = hi >>> 16 & 255;
		out[2] = hi >>> 8 & 255;
		out[3] = hi & 255;
		out[4] = lo >>> 24 & 255;
		out[5] = lo >>> 16 & 255;
		out[6] = lo >>> 8 & 255;
		out[7] = lo & 255;
		return out;
	}
	function encodedField(field) {
		if (typeof field === "string") {
			const data = utf8(field);
			return concatBytes(Uint8Array.of(TAG_STRING), u32be(data.length), data);
		}
		if (typeof field === "number") {
			if (!Number.isSafeInteger(field) || field < 0) throw new E2eeError("malformed", "field integer must be a safe non-negative number");
			return concatBytes(Uint8Array.of(TAG_INT), u32be(8), u64be(field));
		}
		return concatBytes(Uint8Array.of(TAG_BYTES), u32be(field.length), field);
	}
	function asBufferSource(bytes) {
		if (bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) return bytes.buffer;
		return bytes.slice().buffer;
	}
	var LABEL_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
	function encodeFields(label, fields) {
		if (!LABEL_PATTERN.test(label)) throw new E2eeError("malformed", "label must be lowercase alphanumeric words joined by hyphens");
		const parts = [utf8(label)];
		for (const field of fields) parts.push(encodedField(field));
		return concatBytes(...parts);
	}
	//#endregion
	//#region src/lib/e2ee/aead.ts
	var IV_LENGTH = 12;
	var TAG_LENGTH = 16;
	async function aeadOpen(key, sealed, aad) {
		if (sealed.length < IV_LENGTH + TAG_LENGTH) throw new E2eeError("decrypt_failed", "sealed payload too short");
		try {
			return new Uint8Array(await globalThis.crypto.subtle.decrypt({
				name: "AES-GCM",
				iv: sealed.slice(0, IV_LENGTH),
				additionalData: asBufferSource(aad),
				tagLength: 128
			}, key, sealed.slice(IV_LENGTH)));
		} catch {
			throw new E2eeError("decrypt_failed", "AES-GCM decryption failed");
		}
	}
	//#endregion
	//#region src/lib/e2ee/group-name.ts
	var NAME_MIN_SCALARS = 1;
	var NAME_MAX_SCALARS = 80;
	/**
	* The single canonical group-name rule. The sealed group profile and the web
	* push preview share it, so a previewed name is always a name the profile
	* itself could have carried.
	*/
	function assertCanonicalGroupName(name) {
		for (const char of name) {
			const code = char.codePointAt(0) ?? 0;
			if (code === 0 || code >= 55296 && code <= 57343) throw new E2eeError("malformed", "group name contains NUL or a lone surrogate");
		}
		const scalars = Array.from(name.trim()).length;
		if (scalars < NAME_MIN_SCALARS || scalars > NAME_MAX_SCALARS) throw new E2eeError("malformed", "group name must be 1 to 80 trimmed scalars");
	}
	//#endregion
	//#region src/lib/e2ee/labels.ts
	var PUSH_PREVIEW_AAD_LABEL = "push-preview-v1";
	function pushPreviewAad(groupId, epoch, eventId, kind) {
		return encodeFields(PUSH_PREVIEW_AAD_LABEL, [
			groupId,
			epoch,
			eventId,
			kind
		]);
	}
	var BASE64URL = /^[A-Za-z0-9_-]+$/;
	function parseSealedPushPreview(input) {
		if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
		if (!("v" in input) || !("groupId" in input) || !("epoch" in input)) return null;
		if (!("eventId" in input) || !("kind" in input) || !("ct" in input)) return null;
		const { v, groupId, epoch, eventId, kind, ct } = input;
		if (v !== 1) return null;
		if (typeof groupId !== "string") return null;
		if (typeof epoch !== "number" || !Number.isSafeInteger(epoch) || epoch < 1) return null;
		if (typeof eventId !== "number" || !Number.isSafeInteger(eventId) || eventId < 1) return null;
		if (typeof kind !== "string") return null;
		if (typeof ct !== "string" || ct.length < 1 || ct.length > 512 || !BASE64URL.test(ct)) return null;
		return {
			v: 1,
			groupId,
			epoch,
			eventId,
			kind,
			ct
		};
	}
	async function openWebPushPreview$1(input) {
		const envelope = parseSealedPushPreview(input.envelope);
		if (envelope === null) return null;
		let sealed;
		try {
			sealed = fromBase64Url(envelope.ct);
		} catch {
			return null;
		}
		let plaintext;
		try {
			plaintext = await aeadOpen(input.key, sealed, pushPreviewAad(envelope.groupId, envelope.epoch, envelope.eventId, envelope.kind));
		} catch {
			return null;
		}
		let raw;
		try {
			raw = JSON.parse(fromUtf8(plaintext));
		} catch {
			return null;
		}
		if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
		if (!("v" in raw) || !("groupName" in raw)) return null;
		const keys = Object.keys(raw);
		if (keys.length !== 2 || keys[0] !== "v" || keys[1] !== "groupName") return null;
		const { v, groupName } = raw;
		if (v !== 1 || typeof groupName !== "string") return null;
		try {
			assertCanonicalGroupName(groupName);
		} catch {
			return null;
		}
		return groupName;
	}
	//#endregion
	//#region src/lib/push/failures.ts
	var PushFailure = class extends Error {
		constructor(code, cause) {
			super(code, cause === void 0 ? void 0 : { cause });
			this.name = "PushFailure";
			this.code = code;
			this.retryable = code !== "denied" && code !== "unsupported" && code !== "config";
		}
	};
	//#endregion
	//#region src/lib/push/web-push-preview-store.ts
	var WEB_PUSH_PREVIEW_DB_NAME = "dividimos-push-preview";
	var WEB_PUSH_PREVIEW_ACTIVE_STORE = "active";
	var WEB_PUSH_PREVIEW_KEYS_STORE = "keys";
	var CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
	var NAMESPACE_MAX_CHARS$1 = 512;
	var cachedDatabase = null;
	function requireIndexedDb() {
		const factory = globalThis.indexedDB;
		if (!factory) throw new PushFailure("unsupported");
		return factory;
	}
	function assertAccountScope(input) {
		if (typeof input.namespace !== "string" || input.namespace.length < 1 || input.namespace.length > NAMESPACE_MAX_CHARS$1) throw new E2eeError("malformed", "namespace must be 1 to 512 characters");
		if (typeof input.userId !== "string" || !CANONICAL_UUID.test(input.userId)) throw new E2eeError("malformed", "user id must be a canonical lowercase uuid");
	}
	function isNonextractableAesKey(key) {
		return typeof CryptoKey === "function" && key instanceof CryptoKey && key.type === "secret" && !key.extractable && key.algorithm.name === "AES-GCM";
	}
	function isActiveRecord(value) {
		if (typeof value !== "object" || value === null) return false;
		return "namespace" in value && typeof value.namespace === "string" && "userId" in value && typeof value.userId === "string" && "enabled" in value && typeof value.enabled === "boolean";
	}
	function isStoredPreviewKey(value) {
		if (typeof value !== "object" || value === null) return false;
		return "namespace" in value && typeof value.namespace === "string" && "userId" in value && typeof value.userId === "string" && "groupId" in value && typeof value.groupId === "string" && "epoch" in value && Number.isSafeInteger(value.epoch) && "key" in value && isNonextractableAesKey(value.key);
	}
	function awaitRequest(request) {
		const { promise, resolve, reject } = Promise.withResolvers();
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? /* @__PURE__ */ new Error("indexeddb request failed"));
		return promise;
	}
	function openWebPushPreviewDatabase() {
		if (cachedDatabase) return Promise.resolve(cachedDatabase);
		const { promise, resolve, reject } = Promise.withResolvers();
		const request = requireIndexedDb().open(WEB_PUSH_PREVIEW_DB_NAME, 1);
		request.onupgradeneeded = () => {
			const database = request.result;
			if (!database.objectStoreNames.contains("active")) database.createObjectStore(WEB_PUSH_PREVIEW_ACTIVE_STORE, { keyPath: ["namespace", "userId"] });
			if (!database.objectStoreNames.contains("keys")) database.createObjectStore(WEB_PUSH_PREVIEW_KEYS_STORE, { keyPath: [
				"namespace",
				"userId",
				"groupId",
				"epoch"
			] });
		};
		request.onsuccess = () => {
			const database = request.result;
			database.onversionchange = () => {
				database.close();
				if (cachedDatabase === database) cachedDatabase = null;
			};
			cachedDatabase = database;
			resolve(database);
		};
		request.onerror = () => reject(request.error ?? /* @__PURE__ */ new Error("failed to open the push preview database"));
		return promise;
	}
	function runTransaction(mode, task) {
		return openWebPushPreviewDatabase().then((database) => {
			const transaction = database.transaction([WEB_PUSH_PREVIEW_ACTIVE_STORE, WEB_PUSH_PREVIEW_KEYS_STORE], mode);
			const stores = {
				active: transaction.objectStore(WEB_PUSH_PREVIEW_ACTIVE_STORE),
				keys: transaction.objectStore(WEB_PUSH_PREVIEW_KEYS_STORE)
			};
			const { promise, resolve, reject } = Promise.withResolvers();
			let settled = false;
			let outcome = null;
			transaction.oncomplete = () => {
				if (outcome) resolve(outcome.value);
				else reject(/* @__PURE__ */ new Error("indexeddb transaction completed without a result"));
			};
			transaction.onabort = () => {
				if (settled) return;
				settled = true;
				reject(transaction.error ?? /* @__PURE__ */ new Error("indexeddb transaction aborted"));
			};
			transaction.onerror = () => {
				if (settled) return;
				settled = true;
				reject(transaction.error ?? /* @__PURE__ */ new Error("indexeddb transaction failed"));
			};
			task(stores).then((value) => {
				outcome = { value };
			}, (error) => {
				settled = true;
				reject(error);
			});
			return promise;
		});
	}
	async function readWebPushPreviewSession(input) {
		assertAccountScope(input);
		const record = await runTransaction("readonly", ({ active }) => awaitRequest(active.get([input.namespace, input.userId])));
		return isActiveRecord(record) ? {
			namespace: record.namespace,
			userId: record.userId,
			enabled: record.enabled
		} : null;
	}
	async function readWebPushPreviewOpening(input) {
		assertAccountScope(input);
		if (!CANONICAL_UUID.test(input.groupId)) throw new E2eeError("malformed", "group id must be a canonical lowercase uuid");
		if (!Number.isSafeInteger(input.epoch) || input.epoch < 1) throw new E2eeError("malformed", "epoch must be a positive integer");
		return runTransaction("readonly", (stores) => {
			const activeRequest = stores.active.get([input.namespace, input.userId]);
			const keyRequest = stores.keys.get([
				input.namespace,
				input.userId,
				input.groupId,
				input.epoch
			]);
			return Promise.all([awaitRequest(activeRequest), awaitRequest(keyRequest)]).then(([activeValue, keyValue]) => ({
				active: isActiveRecord(activeValue) ? {
					namespace: activeValue.namespace,
					userId: activeValue.userId,
					enabled: activeValue.enabled
				} : null,
				key: isStoredPreviewKey(keyValue) ? keyValue.key : null
			}));
		});
	}
	//#endregion
	//#region src/lib/push/web-push-preview-worker.ts
	var GENERIC_OUTCOME = { kind: "generic" };
	var NAMESPACE_MAX_CHARS = 512;
	var USER_ID_MAX_CHARS = 64;
	async function openWebPushPreview(binding) {
		if (typeof binding !== "object" || binding === null || typeof binding.namespace !== "string" || binding.namespace.length < 1 || binding.namespace.length > NAMESPACE_MAX_CHARS || typeof binding.recipientUserId !== "string" || binding.recipientUserId.length < 1 || binding.recipientUserId.length > USER_ID_MAX_CHARS || !Number.isSafeInteger(binding.eventId) || binding.eventId < 1) return GENERIC_OUTCOME;
		let sealedText;
		try {
			sealedText = JSON.stringify(binding.sealed);
		} catch {
			return GENERIC_OUTCOME;
		}
		if (sealedText === void 0 || sealedText.length > 2048) return GENERIC_OUTCOME;
		if (typeof Notification !== "undefined" && Notification.permission !== "granted") return GENERIC_OUTCOME;
		const envelope = parseSealedPushPreview(binding.sealed);
		if (envelope === null || envelope.eventId !== binding.eventId) return GENERIC_OUTCOME;
		try {
			return await openWithActiveKey(binding, envelope);
		} catch {
			return GENERIC_OUTCOME;
		}
	}
	async function openWithActiveKey(binding, envelope) {
		const opening = await readWebPushPreviewOpening({
			namespace: binding.namespace,
			userId: binding.recipientUserId,
			groupId: envelope.groupId,
			epoch: envelope.epoch
		});
		if (opening.active === null || opening.active.enabled !== true || opening.key === null) return GENERIC_OUTCOME;
		const groupName = await openWebPushPreview$1({
			key: opening.key,
			envelope
		});
		if (groupName === null) return GENERIC_OUTCOME;
		const recheck = await readWebPushPreviewSession({
			namespace: binding.namespace,
			userId: binding.recipientUserId
		});
		if (recheck === null || recheck.enabled !== true) return GENERIC_OUTCOME;
		return {
			kind: "group_name",
			groupName
		};
	}
	//#endregion
	exports.openWebPushPreview = openWebPushPreview;
	return exports;
})({});
