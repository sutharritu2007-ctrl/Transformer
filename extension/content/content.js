(() => {
    // Prevent the content script from being installed more than once.
    if (globalThis.__transformerInspectorInstalled) {
        return;
    }

    globalThis.__transformerInspectorInstalled = true;

    const MAX_UNDO_DEPTH = 20;
    const STRUCTURAL_UNDO_SCHEMA_VERSION = 2;
    const MIXED_UNDO_SCHEMA_VERSION = 3;
    const SUPPORTED_STRUCTURAL_OPS = new Set(["createContainer", "group"]);
    const SUPPORTED_MIXED_OPS = new Set([
        "createContainer",
        "group",
        "style",
        "addClass",
        "removeClass",
        "setAttr",
        "removeAttr",
    ]);
    const HAS_OWN = Object.prototype.hasOwnProperty;

    // Isolated content-script state (never serialized or sent over runtime messaging).
    let currentEpoch = 0;
    let activeRegistry = null;
    let activeBlueprint = null;
    let activeHost = null;
    const undoStack = [];
    const ownedContainers = new WeakSet();

    function isValidRegistry(registry) {
        return (
            typeof registry === "object" &&
            registry !== null &&
            typeof registry.resolve === "function" &&
            Number.isInteger(registry.epoch)
        );
    }

    function isStructuralUndoRecord(record) {
        return (
            typeof record === "object" &&
            record !== null &&
            record.schemaVersion === STRUCTURAL_UNDO_SCHEMA_VERSION &&
            Array.isArray(record.journal)
        );
    }

    function isMixedUndoRecord(record) {
        return (
            typeof record === "object" &&
            record !== null &&
            record.schemaVersion === MIXED_UNDO_SCHEMA_VERSION &&
            Array.isArray(record.journal)
        );
    }

    function getUndoStatusFields() {
        const hasTop = undoStack.length > 0;
        const top = hasTop ? undoStack[undoStack.length - 1] : null;
        const topIsV3 = hasTop && isMixedUndoRecord(top);
        const topIsV2 = hasTop && !topIsV3 && isStructuralUndoRecord(top);
        const topIsJournaled = topIsV3 || topIsV2;
        return {
            canUndo: hasTop,
            undoDepth: undoStack.length,
            topUndoVersion: hasTop ? (topIsV3 ? 3 : topIsV2 ? 2 : 1) : null,
            topUndoRetryable: topIsJournaled && typeof top.retryable === "boolean" ? top.retryable : null,
            topUndoMovable: topIsJournaled && typeof top.movable === "boolean" ? top.movable : null,
        };
    }

    function toSafeInt(value, fallback = 0) {
        return Number.isInteger(value) ? value : fallback;
    }

    function toSafeStringArray(value) {
        if (!Array.isArray(value)) return [];
        const out = [];
        for (const item of value) {
            if (typeof item === "string") out.push(item);
        }
        return out;
    }

    function projectError(err) {
        if (!err || typeof err !== "object") return null;
        return {
            code: typeof err.code === "string" ? err.code : "UNKNOWN_ERROR",
            message: typeof err.message === "string" ? err.message : String(err),
        };
    }

    function projectDiagnosticList(list) {
        if (!Array.isArray(list)) return [];
        const out = [];
        for (const d of list) {
            if (!d || typeof d !== "object") continue;
            out.push({
                level: typeof d.level === "string" ? d.level : "info",
                code: typeof d.code === "string" ? d.code : "",
                message: typeof d.message === "string" ? d.message : "",
                ...(typeof d.operationId === "string" ? { operationId: d.operationId } : {}),
                ...(typeof d.containerId === "string" ? { containerId: d.containerId } : {}),
                ...(typeof d.targetId === "string" ? { targetId: d.targetId } : {}),
            });
        }
        return out;
    }

    function projectFindingList(list) {
        if (!Array.isArray(list)) return [];
        const out = [];
        for (const f of list) {
            if (!f || typeof f !== "object") continue;
            out.push({
                severity: typeof f.severity === "string" ? f.severity : "info",
                code: typeof f.code === "string" ? f.code : "",
                message: typeof f.message === "string" ? f.message : "",
                ...(typeof f.operationId === "string" ? { operationId: f.operationId } : {}),
                ...(typeof f.containerId === "string" ? { containerId: f.containerId } : {}),
            });
        }
        return out;
    }

    function projectStructuralResultList(list) {
        if (!Array.isArray(list)) return [];
        const out = [];
        for (const r of list) {
            if (!r || typeof r !== "object") continue;
            const err = projectError(r.error);
            out.push({
                operationId: typeof r.operationId === "string" ? r.operationId : "",
                containerId: typeof r.containerId === "string" ? r.containerId : "",
                ...(typeof r.targetId === "string" ? { targetId: r.targetId } : {}),
                ...(typeof r.op === "string" ? { op: r.op } : {}),
                ...(typeof r.kind === "string" ? { kind: r.kind } : {}),
                status: typeof r.status === "string" ? r.status : "unknown",
                ...(typeof r.classification === "string" ? { classification: r.classification } : {}),
                ...(typeof r.changed === "boolean" ? { changed: r.changed } : {}),
                ...(typeof r.mutated === "boolean" ? { mutated: r.mutated } : {}),
                ...(typeof r.verified === "boolean" ? { verified: r.verified } : {}),
                ...(typeof r.possiblyChanged === "boolean" ? { possiblyChanged: r.possiblyChanged } : {}),
                ...(typeof r.outcomeUnverified === "boolean" ? { outcomeUnverified: r.outcomeUnverified } : {}),
                ...(typeof r.partialThrow === "boolean" ? { partialThrow: r.partialThrow } : {}),
                ...(Number.isInteger(r.movedCount) ? { movedCount: r.movedCount } : {}),
                ...(err ? { error: err } : {}),
            });
        }
        return out;
    }

    function projectResolvedSummary(list) {
        if (!Array.isArray(list)) return [];
        const out = [];
        for (const s of list) {
            if (!s || typeof s !== "object") continue;
            out.push({
                operationId: typeof s.operationId === "string" ? s.operationId : "",
                containerId: typeof s.containerId === "string" ? s.containerId : "",
                ...(typeof s.targetId === "string" ? { targetId: s.targetId } : {}),
                kind: typeof s.kind === "string" ? s.kind : "",
                finalStatus: typeof s.finalStatus === "string" ? s.finalStatus : "",
                mutated: Boolean(s.mutated),
            });
        }
        return out;
    }

    function projectStructuralApplyReport(report) {
        if (!report || typeof report !== "object") return null;
        const v = report.verification && typeof report.verification === "object"
            ? report.verification
            : null;
        const err = projectError(report.error);
        return {
            schemaVersion: toSafeInt(report.schemaVersion, STRUCTURAL_UNDO_SCHEMA_VERSION),
            success: Boolean(report.success),
            phase: typeof report.phase === "string" ? report.phase : "execution",
            status: typeof report.status === "string" ? report.status : "failed",
            epoch: Number.isInteger(report.epoch) ? report.epoch : null,
            createdCount: toSafeInt(report.createdCount),
            movedCount: toSafeInt(report.movedCount),
            failedCount: toSafeInt(report.failedCount),
            skippedCount: toSafeInt(report.skippedCount),
            createdContainerIds: toSafeStringArray(report.createdContainerIds),
            results: projectStructuralResultList(report.results),
            diagnostics: projectDiagnosticList(report.diagnostics),
            requiresRuntimeVerification: Boolean(report.requiresRuntimeVerification),
            verification: v ? {
                status: typeof v.status === "string" ? v.status : "skipped",
                checkedCount: toSafeInt(v.checkedCount),
                unverifiableCount: toSafeInt(v.unverifiableCount),
                findings: projectFindingList(v.findings),
                rollbacks: projectStructuralResultList(v.rollbacks),
            } : null,
            ...(err ? { error: err } : {}),
            hasUndoRecord: Boolean(report.undoRecord),
        };
    }

    function projectStructuralUndoReport(report) {
        if (!report || typeof report !== "object") return null;
        return {
            schemaVersion: toSafeInt(report.schemaVersion, STRUCTURAL_UNDO_SCHEMA_VERSION),
            success: Boolean(report.success),
            status: typeof report.status === "string" ? report.status : "failed",
            epoch: Number.isInteger(report.epoch) ? report.epoch : null,
            restoredCount: toSafeInt(report.restoredCount),
            alreadyRestoredCount: toSafeInt(report.alreadyRestoredCount),
            conflictCount: toSafeInt(report.conflictCount),
            failedCount: toSafeInt(report.failedCount),
            movable: Boolean(report.movable),
            retryable: Boolean(report.retryable),
            results: projectStructuralResultList(report.results),
            resolvedSummary: projectResolvedSummary(report.resolvedSummary),
            hasResidualUndoRecord: Boolean(report.undoRecord),
        };
    }

    function projectMixedFlatSnapshot(value) {
        if (value === null) return null;
        if (typeof value === "string" || typeof value === "boolean") return value;
        if (typeof value === "number") return Number.isFinite(value) ? value : null;
        if (typeof value !== "object" || Array.isArray(value)) return undefined;
        const proto = Object.getPrototypeOf(value);
        if (proto !== Object.prototype && proto !== null) return undefined;
        const out = {};
        for (const key of Object.keys(value)) {
            const v = value[key];
            if (v === null || typeof v === "string" || typeof v === "boolean") {
                out[key] = v;
            } else if (typeof v === "number" && Number.isFinite(v)) {
                out[key] = v;
            }
        }
        return out;
    }

    function projectMixedFindingList(list) {
        if (!Array.isArray(list)) return [];
        const out = [];
        for (const f of list) {
            if (!f || typeof f !== "object") continue;
            const entry = {
                severity: typeof f.severity === "string" ? f.severity : "info",
                code: typeof f.code === "string" ? f.code : "",
                message: typeof f.message === "string" ? f.message : "",
                ...(typeof f.operationId === "string" ? { operationId: f.operationId } : {}),
                ...(typeof f.containerId === "string" ? { containerId: f.containerId } : {}),
                ...(typeof f.targetId === "string" ? { targetId: f.targetId } : {}),
                ...(typeof f.scope === "string" ? { scope: f.scope } : {}),
            };
            if (HAS_OWN.call(f, "before")) {
                const before = projectMixedFlatSnapshot(f.before);
                if (before !== undefined) entry.before = before;
            }
            if (HAS_OWN.call(f, "after")) {
                const after = projectMixedFlatSnapshot(f.after);
                if (after !== undefined) entry.after = after;
            }
            out.push(entry);
        }
        return out;
    }

    function projectMixedResultList(list) {
        if (!Array.isArray(list)) return [];
        const out = [];
        for (const r of list) {
            if (!r || typeof r !== "object") continue;
            const err = projectError(r.error);
            out.push({
                ...(typeof r.entryId === "string" ? { entryId: r.entryId } : {}),
                ...(Number.isInteger(r.seq) ? { seq: r.seq } : {}),
                operationId: typeof r.operationId === "string" ? r.operationId : "",
                ...(typeof r.containerId === "string" ? { containerId: r.containerId } : {}),
                ...(typeof r.targetId === "string" ? { targetId: r.targetId } : {}),
                ...(typeof r.targetKind === "string" ? { targetKind: r.targetKind } : {}),
                ...(typeof r.op === "string" ? { op: r.op } : {}),
                ...(typeof r.variable === "string" ? { variable: r.variable } : {}),
                ...(typeof r.kind === "string" ? { kind: r.kind } : {}),
                status: typeof r.status === "string" ? r.status : "unknown",
                ...(typeof r.classification === "string" ? { classification: r.classification } : {}),
                ...(typeof r.changed === "boolean" ? { changed: r.changed } : {}),
                ...(typeof r.mutated === "boolean" ? { mutated: r.mutated } : {}),
                ...(typeof r.verified === "boolean" ? { verified: r.verified } : {}),
                ...(typeof r.uncertain === "boolean" ? { uncertain: r.uncertain } : {}),
                ...(typeof r.possiblyChanged === "boolean" ? { possiblyChanged: r.possiblyChanged } : {}),
                ...(typeof r.outcomeUnverified === "boolean" ? { outcomeUnverified: r.outcomeUnverified } : {}),
                ...(typeof r.partialThrow === "boolean" ? { partialThrow: r.partialThrow } : {}),
                ...(Number.isInteger(r.movedCount) ? { movedCount: r.movedCount } : {}),
                ...(err ? { error: err } : {}),
            });
        }
        return out;
    }

    function projectMixedResolvedSummary(list) {
        if (!Array.isArray(list)) return [];
        const out = [];
        for (const s of list) {
            if (!s || typeof s !== "object") continue;
            out.push({
                entryId: typeof s.entryId === "string" ? s.entryId : "",
                seq: toSafeInt(s.seq),
                kind: typeof s.kind === "string" ? s.kind : "",
                operationId: typeof s.operationId === "string" ? s.operationId : "",
                ...(typeof s.containerId === "string" ? { containerId: s.containerId } : {}),
                ...(typeof s.targetId === "string" ? { targetId: s.targetId } : {}),
                finalStatus: typeof s.finalStatus === "string" ? s.finalStatus : "",
                mutated: Boolean(s.mutated),
            });
        }
        return out;
    }

    function projectMixedApplyReport(report) {
        if (!report || typeof report !== "object") return null;
        const v = report.verification && typeof report.verification === "object"
            ? report.verification
            : null;
        const err = projectError(report.error);
        return {
            schemaVersion: toSafeInt(report.schemaVersion, MIXED_UNDO_SCHEMA_VERSION),
            success: Boolean(report.success),
            phase: typeof report.phase === "string" ? report.phase : "execution",
            status: typeof report.status === "string" ? report.status : "failed",
            epoch: Number.isInteger(report.epoch) ? report.epoch : null,
            createdCount: toSafeInt(report.createdCount),
            movedCount: toSafeInt(report.movedCount),
            visualCount: toSafeInt(report.visualCount),
            globalCount: toSafeInt(report.globalCount),
            failedCount: toSafeInt(report.failedCount),
            skippedCount: toSafeInt(report.skippedCount),
            createdContainerIds: toSafeStringArray(report.createdContainerIds),
            executedOperationIds: toSafeStringArray(report.executedOperationIds),
            results: projectMixedResultList(report.results),
            diagnostics: projectDiagnosticList(report.diagnostics),
            requiresRuntimeVerification: Boolean(report.requiresRuntimeVerification),
            verification: v ? {
                status: typeof v.status === "string" ? v.status : "skipped",
                checkedCount: toSafeInt(v.checkedCount),
                unverifiableCount: toSafeInt(v.unverifiableCount),
                findings: projectMixedFindingList(v.findings),
                rollbacks: projectMixedResultList(v.rollbacks),
            } : null,
            ...(err ? { error: err } : {}),
            hasUndoRecord: isMixedUndoRecord(report.undoRecord),
        };
    }

    function projectMixedUndoReport(report) {
        if (!report || typeof report !== "object") return null;
        return {
            schemaVersion: toSafeInt(report.schemaVersion, MIXED_UNDO_SCHEMA_VERSION),
            success: Boolean(report.success),
            status: typeof report.status === "string" ? report.status : "failed",
            epoch: Number.isInteger(report.epoch) ? report.epoch : null,
            restoredCount: toSafeInt(report.restoredCount),
            alreadyRestoredCount: toSafeInt(report.alreadyRestoredCount),
            conflictCount: toSafeInt(report.conflictCount),
            failedCount: toSafeInt(report.failedCount),
            movable: Boolean(report.movable),
            retryable: Boolean(report.retryable),
            results: projectMixedResultList(report.results),
            resolvedSummary: projectMixedResolvedSummary(report.resolvedSummary),
            hasResidualUndoRecord: isMixedUndoRecord(report.undoRecord),
        };
    }

    function pushUndoRecord(record) {
        undoStack.push(record);
        while (undoStack.length > MAX_UNDO_DEPTH) {
            undoStack.shift();
        }
    }

    function getErrorMessage(error) {
        return error instanceof Error ? error.message : String(error);
    }

    function handleInspectPage(sendResponse) {
        // Invalidate previous inspection state up front while preserving undoStack.
        const epoch = ++currentEpoch;
        activeRegistry = null;
        activeBlueprint = null;
        activeHost = null;

        const inspector = globalThis.TransformerInspector;
        if (!inspector || typeof inspector.inspect !== "function") {
            sendResponse({
                success: false,
                error: "TransformerInspector is not available.",
                code: "MISSING_INSPECTOR",
            });
            return;
        }

        try {
            const { blueprint, registry } = inspector.inspect({ epoch });
            if (!blueprint || !isValidRegistry(registry) || registry.epoch !== epoch) {
                sendResponse({
                    success: false,
                    error: "Page inspection returned an invalid blueprint or registry.",
                    code: "INVALID_INSPECTION_RESULT",
                });
                return;
            }

            // Retain live state for future APPLY_PLAN calls without clearing undoStack.
            activeRegistry = registry;
            activeBlueprint = blueprint;
            activeHost = location.hostname;

            sendResponse({ success: true, data: blueprint });
        } catch (error) {
            console.error("Transformer inspection error:", error);
            sendResponse({ success: false, error: getErrorMessage(error) });
        }
    }

    function handleApplyPlan(message, sendResponse) {
        const engine = globalThis.TransformerEngine;
        if (!engine || typeof engine.applyTransformation !== "function") {
            sendResponse({
                success: false,
                error: "TransformerEngine is not available.",
                code: "MISSING_ENGINE",
                ...getUndoStatusFields(),
            });
            return;
        }

        if (!isValidRegistry(activeRegistry) || !activeBlueprint) {
            sendResponse({
                success: false,
                error: "No valid page inspection is available. Inspect the page first.",
                code: "MISSING_REGISTRY",
                ...getUndoStatusFields(),
            });
            return;
        }

        const payload = message?.payload;
        if (
            typeof payload !== "object" ||
            payload === null ||
            !Object.prototype.hasOwnProperty.call(payload, "compileResult") ||
            payload.compileResult === undefined
        ) {
            sendResponse({
                success: false,
                error: "Missing compileResult in APPLY_PLAN payload.",
                code: "MISSING_COMPILE_RESULT",
                ...getUndoStatusFields(),
            });
            return;
        }

        try {
            const report = engine.applyTransformation(payload.compileResult, {
                registry: activeRegistry,
                expectedEpoch: currentEpoch,
                expectedHost: activeHost,
                rootElement: document.documentElement,
            });

            if (report && report.undoRecord) {
                undoStack.push(report.undoRecord);
                while (undoStack.length > MAX_UNDO_DEPTH) {
                    undoStack.shift();
                }
            }

            const { undoRecord, ...serializableReport } = report || {};
            sendResponse({
                success: Boolean(serializableReport.success),
                status: serializableReport.status,
                appliedCount: serializableReport.appliedCount ?? 0,
                noopCount: serializableReport.noopCount ?? 0,
                failedCount: serializableReport.failedCount ?? 0,
                report: serializableReport,
                ...getUndoStatusFields(),
            });
        } catch (error) {
            console.error("Transformer apply error:", error);
            sendResponse({
                success: false,
                error: getErrorMessage(error),
                code: "APPLY_EXECUTION_ERROR",
                ...getUndoStatusFields(),
            });
        }
    }

    function handleApplyStructuralPlan(message, sendResponse) {
        const engine = globalThis.TransformerStructuralEngine;
        if (!engine || typeof engine.applyStructuralPlan !== "function") {
            sendResponse({
                success: false,
                error: "TransformerStructuralEngine is not available.",
                code: "MISSING_STRUCTURAL_ENGINE",
                ...getUndoStatusFields(),
            });
            return;
        }

        if (!isValidRegistry(activeRegistry) || !activeBlueprint) {
            sendResponse({
                success: false,
                error: "No valid page inspection is available. Inspect the page first.",
                code: "MISSING_REGISTRY",
                ...getUndoStatusFields(),
            });
            return;
        }

        const payload = message?.payload;
        if (
            typeof payload !== "object" ||
            payload === null ||
            Array.isArray(payload) ||
            !HAS_OWN.call(payload, "plan") ||
            typeof payload.plan !== "object" ||
            payload.plan === null ||
            Array.isArray(payload.plan)
        ) {
            sendResponse({
                success: false,
                error: "Missing or invalid plan in APPLY_STRUCTURAL_PLAN payload.",
                code: "MISSING_STRUCTURAL_PLAN",
                ...getUndoStatusFields(),
            });
            return;
        }

        if (HAS_OWN.call(payload, "expectedEpoch") && payload.expectedEpoch !== undefined) {
            if (!Number.isInteger(payload.expectedEpoch) || payload.expectedEpoch !== currentEpoch) {
                sendResponse({
                    success: false,
                    status: "failed",
                    error: "Inspection epoch mismatch.",
                    code: "STALE_INSPECTION",
                    ...getUndoStatusFields(),
                });
                return;
            }
        }

        if (HAS_OWN.call(payload, "expectedHost") && payload.expectedHost !== undefined) {
            if (typeof payload.expectedHost !== "string" || payload.expectedHost !== activeHost) {
                sendResponse({
                    success: false,
                    status: "failed",
                    error: "Hostname mismatch.",
                    code: "HOST_MISMATCH",
                    ...getUndoStatusFields(),
                });
                return;
            }
        }

        // Explicitly restrict executable structural operations at the runtime boundary.
        try {
            const ops = payload.plan.operations;
            if (Array.isArray(ops)) {
                for (let i = 0; i < ops.length; i++) {
                    const opObj = ops[i];
                    if (
                        typeof opObj === "object" &&
                        opObj !== null &&
                        HAS_OWN.call(opObj, "op") &&
                        typeof opObj.op === "string" &&
                        !SUPPORTED_STRUCTURAL_OPS.has(opObj.op)
                    ) {
                        sendResponse({
                            success: false,
                            status: "failed",
                            error: `Unsupported structural operation "${opObj.op}". Only createContainer and group are supported.`,
                            code: "UNSUPPORTED_STRUCTURAL_OPERATION",
                            ...getUndoStatusFields(),
                        });
                        return;
                    }
                }
            }
        } catch (error) {
            sendResponse({
                success: false,
                status: "failed",
                error: getErrorMessage(error),
                code: "APPLY_STRUCTURAL_EXECUTION_ERROR",
                ...getUndoStatusFields(),
            });
            return;
        }

        try {
            const report = engine.applyStructuralPlan(payload.plan, activeBlueprint, {
                registry: activeRegistry,
                expectedEpoch: currentEpoch,
                expectedHost: activeHost,
                rootElement: document.documentElement,
                document,
                ownedContainers,
            });

            if (report && report.undoRecord) {
                pushUndoRecord(report.undoRecord);
            }

            const safeReport = projectStructuralApplyReport(report);
            const topErr = safeReport?.error;
            sendResponse({
                success: Boolean(safeReport?.success),
                status: safeReport?.status || "failed",
                createdCount: safeReport?.createdCount ?? 0,
                movedCount: safeReport?.movedCount ?? 0,
                failedCount: safeReport?.failedCount ?? 0,
                skippedCount: safeReport?.skippedCount ?? 0,
                createdContainerIds: safeReport?.createdContainerIds ?? [],
                ...(topErr ? { code: topErr.code, error: topErr.message } : {}),
                report: safeReport,
                ...getUndoStatusFields(),
            });
        } catch (error) {
            console.error("Transformer structural apply error:", error);
            sendResponse({
                success: false,
                error: getErrorMessage(error),
                code: "APPLY_STRUCTURAL_EXECUTION_ERROR",
                ...getUndoStatusFields(),
            });
        }
    }

    function handleApplyMixedPlan(message, sendResponse) {
        const engine = globalThis.TransformerMixedEngine;
        if (!engine || typeof engine.applyMixedPlan !== "function") {
            sendResponse({
                success: false,
                error: "TransformerMixedEngine is not available.",
                code: "MISSING_MIXED_ENGINE",
                ...getUndoStatusFields(),
            });
            return;
        }

        if (!isValidRegistry(activeRegistry) || !activeBlueprint) {
            sendResponse({
                success: false,
                error: "No valid page inspection is available. Inspect the page first.",
                code: "MISSING_REGISTRY",
                ...getUndoStatusFields(),
            });
            return;
        }

        let plan;
        try {
            const payload = message?.payload;
            if (
                typeof payload !== "object" ||
                payload === null ||
                Array.isArray(payload) ||
                !HAS_OWN.call(payload, "plan")
            ) {
                sendResponse({
                    success: false,
                    error: "Missing or invalid plan in APPLY_MIXED_PLAN payload.",
                    code: "MISSING_MIXED_PLAN",
                    ...getUndoStatusFields(),
                });
                return;
            }

            const rawPlan = payload.plan;
            if (typeof rawPlan !== "object" || rawPlan === null || Array.isArray(rawPlan)) {
                sendResponse({
                    success: false,
                    error: "Missing or invalid plan in APPLY_MIXED_PLAN payload.",
                    code: "MISSING_MIXED_PLAN",
                    ...getUndoStatusFields(),
                });
                return;
            }

            if (HAS_OWN.call(payload, "expectedEpoch")) {
                const reqEpoch = payload.expectedEpoch;
                if (reqEpoch !== undefined && (!Number.isInteger(reqEpoch) || reqEpoch !== currentEpoch)) {
                    sendResponse({
                        success: false,
                        status: "failed",
                        error: "Inspection epoch mismatch.",
                        code: "STALE_INSPECTION",
                        ...getUndoStatusFields(),
                    });
                    return;
                }
            }

            if (HAS_OWN.call(payload, "expectedHost")) {
                const reqHost = payload.expectedHost;
                if (reqHost !== undefined && (typeof reqHost !== "string" || reqHost !== activeHost)) {
                    sendResponse({
                        success: false,
                        status: "failed",
                        error: "Hostname mismatch.",
                        code: "HOST_MISMATCH",
                        ...getUndoStatusFields(),
                    });
                    return;
                }
            }

            if (HAS_OWN.call(rawPlan, "operations")) {
                const ops = rawPlan.operations;
                if (Array.isArray(ops)) {
                    for (let i = 0; i < ops.length; i++) {
                        const opObj = ops[i];
                        if (
                            typeof opObj === "object" &&
                            opObj !== null &&
                            HAS_OWN.call(opObj, "op")
                        ) {
                            const opName = opObj.op;
                            if (typeof opName === "string" && !SUPPORTED_MIXED_OPS.has(opName)) {
                                sendResponse({
                                    success: false,
                                    status: "failed",
                                    error: `Unsupported mixed operation "${opName}".`,
                                    code: "UNSUPPORTED_MIXED_OPERATION",
                                    ...getUndoStatusFields(),
                                });
                                return;
                            }
                        }
                    }
                }
            }

            plan = rawPlan;
        } catch (error) {
            sendResponse({
                success: false,
                status: "failed",
                error: getErrorMessage(error),
                code: "APPLY_MIXED_EXECUTION_ERROR",
                ...getUndoStatusFields(),
            });
            return;
        }

        try {
            const report = engine.applyMixedPlan(plan, activeBlueprint, {
                registry: activeRegistry,
                expectedEpoch: currentEpoch,
                expectedHost: activeHost,
                rootElement: document.documentElement,
                document,
                ownedContainers,
            });

            if (report && report.undoRecord !== null && report.undoRecord !== undefined && isMixedUndoRecord(report.undoRecord)) {
                pushUndoRecord(report.undoRecord);
            }

            const safeReport = projectMixedApplyReport(report);
            const topErr = safeReport?.error;
            sendResponse({
                success: Boolean(safeReport?.success),
                status: safeReport?.status || "failed",
                createdCount: safeReport?.createdCount ?? 0,
                movedCount: safeReport?.movedCount ?? 0,
                visualCount: safeReport?.visualCount ?? 0,
                globalCount: safeReport?.globalCount ?? 0,
                failedCount: safeReport?.failedCount ?? 0,
                skippedCount: safeReport?.skippedCount ?? 0,
                createdContainerIds: safeReport?.createdContainerIds ?? [],
                executedOperationIds: safeReport?.executedOperationIds ?? [],
                ...(topErr ? { code: topErr.code, error: topErr.message } : {}),
                report: safeReport,
                ...getUndoStatusFields(),
            });
        } catch (error) {
            console.error("Transformer mixed apply error:", error);
            sendResponse({
                success: false,
                error: getErrorMessage(error),
                code: "APPLY_MIXED_EXECUTION_ERROR",
                ...getUndoStatusFields(),
            });
        }
    }

    function handleUndoLast(sendResponse) {
        if (undoStack.length === 0) {
            const engine = globalThis.TransformerEngine;
            if (!engine || typeof engine.undoTransformation !== "function") {
                sendResponse({
                    success: false,
                    error: "TransformerEngine is not available.",
                    code: "MISSING_ENGINE",
                    ...getUndoStatusFields(),
                });
                return;
            }
            sendResponse({
                success: false,
                status: "empty",
                error: "No transformation available to undo.",
                code: "UNDO_STACK_EMPTY",
                canUndo: false,
                undoDepth: 0,
                topUndoVersion: null,
                topUndoRetryable: null,
                topUndoMovable: null,
            });
            return;
        }

        const record = undoStack[undoStack.length - 1];

        if (isMixedUndoRecord(record)) {
            const mixedEngine = globalThis.TransformerMixedEngine;
            if (!mixedEngine || typeof mixedEngine.undoMixedTransformation !== "function") {
                sendResponse({
                    success: false,
                    error: "TransformerMixedEngine is not available.",
                    code: "MISSING_MIXED_ENGINE",
                    ...getUndoStatusFields(),
                });
                return;
            }

            try {
                const report = mixedEngine.undoMixedTransformation(record, {
                    ownedContainers,
                    document,
                });

                if (!report || typeof report !== "object" || !HAS_OWN.call(report, "undoRecord")) {
                    sendResponse({
                        success: false,
                        status: "failed",
                        error: "Mixed undo returned a malformed report.",
                        code: "MALFORMED_UNDO_REPORT",
                        ...getUndoStatusFields(),
                    });
                    return;
                }

                if (report.undoRecord === null) {
                    undoStack.pop();
                } else if (isMixedUndoRecord(report.undoRecord)) {
                    undoStack[undoStack.length - 1] = report.undoRecord;
                } else {
                    sendResponse({
                        success: false,
                        status: "failed",
                        error: "Mixed undo returned a malformed residual record.",
                        code: "MALFORMED_UNDO_REPORT",
                        ...getUndoStatusFields(),
                    });
                    return;
                }

                const safeReport = projectMixedUndoReport(report);
                sendResponse({
                    success: Boolean(safeReport?.success),
                    status: safeReport?.status || "failed",
                    restoredCount: safeReport?.restoredCount ?? 0,
                    alreadyRestoredCount: safeReport?.alreadyRestoredCount ?? 0,
                    conflictCount: safeReport?.conflictCount ?? 0,
                    failedCount: safeReport?.failedCount ?? 0,
                    movable: Boolean(safeReport?.movable),
                    retryable: Boolean(safeReport?.retryable),
                    report: safeReport,
                    ...getUndoStatusFields(),
                });
            } catch (error) {
                console.error("Transformer mixed undo error:", error);
                // Preserve the original V3 record when undoMixedTransformation() throws.
                sendResponse({
                    success: false,
                    error: getErrorMessage(error),
                    code: "UNDO_EXECUTION_ERROR",
                    ...getUndoStatusFields(),
                });
            }
            return;
        }

        if (isStructuralUndoRecord(record)) {
            const structuralEngine = globalThis.TransformerStructuralEngine;
            if (!structuralEngine || typeof structuralEngine.undoStructuralTransformation !== "function") {
                sendResponse({
                    success: false,
                    error: "TransformerStructuralEngine is not available.",
                    code: "MISSING_STRUCTURAL_ENGINE",
                    ...getUndoStatusFields(),
                });
                return;
            }

            try {
                const report = structuralEngine.undoStructuralTransformation(record, {
                    ownedContainers,
                    document,
                });

                if (report && report.undoRecord === null) {
                    undoStack.pop();
                } else if (report && report.undoRecord) {
                    undoStack[undoStack.length - 1] = report.undoRecord;
                }

                const safeReport = projectStructuralUndoReport(report);
                sendResponse({
                    success: Boolean(safeReport?.success),
                    status: safeReport?.status || "failed",
                    restoredCount: safeReport?.restoredCount ?? 0,
                    alreadyRestoredCount: safeReport?.alreadyRestoredCount ?? 0,
                    conflictCount: safeReport?.conflictCount ?? 0,
                    failedCount: safeReport?.failedCount ?? 0,
                    movable: Boolean(safeReport?.movable),
                    retryable: Boolean(safeReport?.retryable),
                    report: safeReport,
                    ...getUndoStatusFields(),
                });
            } catch (error) {
                console.error("Transformer structural undo error:", error);
                // Preserve the original V2 record when undoStructuralTransformation() throws.
                sendResponse({
                    success: false,
                    error: getErrorMessage(error),
                    code: "UNDO_EXECUTION_ERROR",
                    ...getUndoStatusFields(),
                });
            }
            return;
        }

        const engine = globalThis.TransformerEngine;
        if (!engine || typeof engine.undoTransformation !== "function") {
            sendResponse({
                success: false,
                error: "TransformerEngine is not available.",
                code: "MISSING_ENGINE",
                ...getUndoStatusFields(),
            });
            return;
        }

        try {
            const report = engine.undoTransformation(record);
            // Intentionally pop after receiving the undo report (including conflict,
            // partial, or failed reports) so partial restores are never retried.
            undoStack.pop();

            sendResponse({
                success: Boolean(report?.success),
                status: report?.status,
                restoredCount: report?.restoredCount ?? 0,
                conflictCount: report?.conflictCount ?? 0,
                failedCount: report?.failedCount ?? 0,
                report,
                ...getUndoStatusFields(),
            });
        } catch (error) {
            console.error("Transformer undo error:", error);
            // Preserve the record when undoTransformation() throws because restoration state is unknown.
            sendResponse({
                success: false,
                error: getErrorMessage(error),
                code: "UNDO_EXECUTION_ERROR",
                ...getUndoStatusFields(),
            });
        }
    }

    function handleGetUndoStatus(sendResponse) {
        sendResponse({
            success: true,
            ...getUndoStatusFields(),
            currentEpoch,
            hasValidRegistry: isValidRegistry(activeRegistry) && activeBlueprint !== null,
        });
    }

    function parseAmbientColor(raw) {
        if (typeof raw !== "string") return null;
        const s = raw.trim().toLowerCase();
        if (!s || s === "transparent" || s === "none") return null;
        const rgbMatch = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/);
        if (rgbMatch) {
            const a = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
            if (!Number.isFinite(a) || a <= 0.01) return null;
            return [
                Math.max(0, Math.min(255, Math.round(Number(rgbMatch[1])))),
                Math.max(0, Math.min(255, Math.round(Number(rgbMatch[2])))),
                Math.max(0, Math.min(255, Math.round(Number(rgbMatch[3])))),
                Math.max(0, Math.min(1, a)),
            ];
        }
        const hexMatch = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
        if (hexMatch) {
            const h = hexMatch[1];
            const full = h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h;
            return [
                parseInt(full.slice(0, 2), 16),
                parseInt(full.slice(2, 4), 16),
                parseInt(full.slice(4, 6), 16),
                1,
            ];
        }
        return null;
    }

    function extractGradientColors(bgImage) {
        if (typeof bgImage !== "string" || !bgImage.includes("gradient")) return [];
        const matches = bgImage.match(/rgba?\([^)]+\)|#[0-9a-fA-F]{3,6}/g) || [];
        const out = [];
        for (let i = 0; i < matches.length && out.length < 4; i++) {
            const c = parseAmbientColor(matches[i]);
            if (c) out.push(c);
        }
        return out;
    }

    function rgbSaturation(rgb) {
        const max = Math.max(rgb[0], rgb[1], rgb[2]) / 255;
        const min = Math.min(rgb[0], rgb[1], rgb[2]) / 255;
        const d = max - min;
        if (d === 0) return 0;
        const l = (max + min) / 2;
        return d / (1 - Math.abs(2 * l - 1));
    }

    function rgbLuminance(rgb) {
        return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
    }

    function compositeOver(fg, bg) {
        const a = fg[3];
        return [
            Math.round(fg[0] * a + bg[0] * (1 - a)),
            Math.round(fg[1] * a + bg[1] * (1 - a)),
            Math.round(fg[2] * a + bg[2] * (1 - a)),
            1,
        ];
    }

    function colorDist(a, b) {
        return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    }

    function resolveEffectiveBackground(el) {
        const layers = [];
        let cur = el;
        let depth = 0;
        while (cur && depth < 12) {
            let cs;
            try {
                cs = getComputedStyle(cur);
            } catch (_) {
                break;
            }
            const bg = parseAmbientColor(cs.backgroundColor);
            if (bg) {
                layers.push(bg);
                if (bg[3] >= 0.99) break;
            }
            const grads = extractGradientColors(cs.backgroundImage);
            if (grads.length > 0) {
                layers.push(grads[0]);
                if (grads[0][3] >= 0.99) break;
            }
            cur = cur.parentElement;
            depth++;
        }
        if (layers.length === 0) return null;
        let out = [255, 255, 255, 1];
        for (let i = layers.length - 1; i >= 0; i--) {
            out = compositeOver(layers[i], out);
        }
        return out.slice(0, 3);
    }

    function sampleAmbientTheme() {
        const bgCandidates = [];
        const accentCandidates = [];
        const samples = [];
        const seenEls = new Set();

        const recordSurface = (el, weight) => {
            if (!el || seenEls.has(el) || typeof getComputedStyle !== "function") return;
            seenEls.add(el);
            let cs;
            try {
                cs = getComputedStyle(el);
            } catch (_) {
                return;
            }
            const bg = parseAmbientColor(cs.backgroundColor);
            if (bg) bgCandidates.push({ rgba: bg, weight });
            const grads = extractGradientColors(cs.backgroundImage);
            for (const g of grads) {
                bgCandidates.push({ rgba: g, weight: weight * 0.85 });
                if (rgbSaturation(g) > 0.22) accentCandidates.push({ rgb: g.slice(0, 3), weight: weight * 1.1 });
            }
        };

        const docEl = document.documentElement;
        const body = document.body;
        recordSurface(docEl, 3.0);
        recordSurface(body, 3.2);

        const themeMeta = document.querySelector('meta[name="theme-color"]');
        const metaColor = themeMeta ? parseAmbientColor(themeMeta.getAttribute("content")) : null;
        if (metaColor) {
            accentCandidates.push({ rgb: metaColor.slice(0, 3), weight: 2.0 });
        }

        // Bounded 3x3 viewport sampling for spatial refraction field (max 9 points).
        const vw = Math.max(window.innerWidth || 0, 1);
        const vh = Math.max(window.innerHeight || 0, 1);
        if (typeof document.elementsFromPoint === "function" && vw > 1 && vh > 1) {
            const xs = [0.16, 0.5, 0.84];
            const ys = [0.14, 0.5, 0.86];
            for (const xf of xs) {
                for (const yf of ys) {
                    const stack = document.elementsFromPoint(Math.floor(vw * xf), Math.floor(vh * yf));
                    let pointRgb = null;
                    for (let i = 0; i < stack.length && i < 3; i++) {
                        recordSurface(stack[i], i === 0 ? 1.4 : 0.8);
                        if (!pointRgb) {
                            pointRgb = resolveEffectiveBackground(stack[i]);
                        }
                    }
                    if (pointRgb) {
                        samples.push({ x: xf, y: yf, rgb: pointRgb });
                    }
                }
            }
        }

        // Small bounded accent scan on prominent landmarks/controls.
        const accentEls = document.querySelectorAll("header, nav, button, a[href], [role='button']");
        for (let i = 0; i < accentEls.length && i < 10; i++) {
            const el = accentEls[i];
            let cs;
            try {
                cs = getComputedStyle(el);
            } catch (_) {
                continue;
            }
            const bg = parseAmbientColor(cs.backgroundColor);
            if (bg && bg[3] > 0.35 && rgbSaturation(bg) > 0.2) {
                accentCandidates.push({ rgb: bg.slice(0, 3), weight: 1.8 });
            }
            const fg = parseAmbientColor(cs.color);
            if (fg && rgbSaturation(fg) > 0.28) {
                accentCandidates.push({ rgb: fg.slice(0, 3), weight: 1.0 });
            }
        }

        const baseFallback = [255, 255, 255, 1];
        const opaqueBgs = bgCandidates.map(({ rgba, weight }) => ({
            rgb: rgba[3] < 0.99 ? compositeOver(rgba, baseFallback).slice(0, 3) : rgba.slice(0, 3),
            weight,
        }));

        let primaryRgb = [228, 232, 238];
        if (opaqueBgs.length > 0) {
            let best = opaqueBgs[0];
            let bestScore = -1;
            for (const cand of opaqueBgs) {
                let score = 0;
                for (const other of opaqueBgs) {
                    if (colorDist(cand.rgb, other.rgb) < 42) score += other.weight;
                }
                if (score > bestScore) {
                    bestScore = score;
                    best = cand;
                }
            }
            primaryRgb = best.rgb;
        } else if (metaColor) {
            primaryRgb = metaColor.slice(0, 3);
        }

        let secondaryRgb = primaryRgb;
        let secBestScore = -1;
        for (const cand of opaqueBgs) {
            if (colorDist(cand.rgb, primaryRgb) < 28) continue;
            const sat = rgbSaturation(cand.rgb);
            const score = cand.weight + sat * 1.6;
            if (score > secBestScore) {
                secBestScore = score;
                secondaryRgb = cand.rgb;
            }
        }

        let accentRgb = secondaryRgb;
        let accBestScore = -1;
        for (const cand of accentCandidates) {
            const sat = rgbSaturation(cand.rgb);
            const lum = rgbLuminance(cand.rgb);
            if (lum < 0.06 || lum > 0.96) continue;
            const score = cand.weight * (0.35 + sat * 1.6);
            if (score > accBestScore) {
                accBestScore = score;
                accentRgb = cand.rgb;
            }
        }

        const luminance = rgbLuminance(primaryRgb);
        const saturation = Math.max(rgbSaturation(primaryRgb), rgbSaturation(accentRgb) * 0.85);
        const warmDelta = (primaryRgb[0] - primaryRgb[2]) * 0.65 + (accentRgb[0] - accentRgb[2]) * 0.35;
        const temperature = warmDelta > 18 ? "warm" : warmDelta < -18 ? "cool" : "neutral";

        return {
            primaryRgb,
            secondaryRgb,
            accentRgb,
            samples,
            luminance: Math.round(luminance * 1000) / 1000,
            saturation: Math.round(saturation * 1000) / 1000,
            temperature,
            isDark: luminance < 0.45,
            source: opaqueBgs.length > 0 || metaColor || samples.length > 0 ? "dom" : "fallback",
        };
    }

    function handleGetAmbientTheme(sendResponse) {
        try {
            sendResponse({ success: true, theme: sampleAmbientTheme() });
        } catch (_) {
            sendResponse({ success: false, theme: null });
        }
    }

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        switch (message?.type) {
            case "INSPECT_PAGE":
                handleInspectPage(sendResponse);
                return false;

            case "APPLY_PLAN":
                handleApplyPlan(message, sendResponse);
                return false;

            case "APPLY_STRUCTURAL_PLAN":
                handleApplyStructuralPlan(message, sendResponse);
                return false;

            case "APPLY_MIXED_PLAN":
                handleApplyMixedPlan(message, sendResponse);
                return false;

            case "UNDO_LAST":
                handleUndoLast(sendResponse);
                return false;

            case "GET_UNDO_STATUS":
                handleGetUndoStatus(sendResponse);
                return false;

            case "GET_AMBIENT_THEME":
                handleGetAmbientTheme(sendResponse);
                return false;

            default:
                // Leave background/other messages unhandled.
                return false;
        }
    });
})();
