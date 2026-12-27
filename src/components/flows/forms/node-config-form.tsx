"use client";

/**
 * The form of one step, by its type. The list and the map's side panel
 * both show this one.
 */

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import {
  Loader2,
  Paperclip,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { canTakeLeads, memberName } from "@/hooks/use-members";
import { retryText } from "@/lib/flows/logic";
import type { CollectInputNodeConfig, HandoffNodeConfig } from "@/lib/flows/types";
import { uploadAccountMedia, MEDIA_MAX_BYTES } from "@/lib/storage/upload-media";
import { newTest, prompt } from "@/lib/flows/simulate";
import { ChatBubble } from "../chat-bubble";
import { useFlowEditor } from "../flow-editor-state";
import { truncate, type BuilderNode } from "../shared";
import { NextNodeRow, SelectRow, StepSelect, TextRow } from "./fields";

/** An id no other option has, also after one was removed. */
function freeId(prefix: string, taken: { reply_id: string }[]): string {
  let i = taken.length + 1;
  while (taken.some((o) => o.reply_id === `${prefix}_${i}`)) i += 1;
  return `${prefix}_${i}`;
}

interface NodeConfigFormProps {
  node: BuilderNode;
  onUpdateConfig: (patch: Record<string, unknown>) => void;
}

export function NodeConfigForm(props: NodeConfigFormProps) {
  const { steps } = useFlowEditor();
  if (!props.node.node_type.startsWith("send_")) return <StepFields {...props} />;
  // An answer shows as [name]: there is no customer yet.
  const vars = Object.fromEntries(steps.map((n) => [n.config.var_key, `[${n.config.var_key}]`]));
  return (
    <>
      <div className="rounded-lg bg-muted/60 p-3">
        <ChatBubble message={prompt({ ...newTest(), vars }, props.node)} />
      </div>
      <StepFields {...props} />
    </>
  );
}

function StepFields({
  node,
  onUpdateConfig,
}: NodeConfigFormProps) {
  const t = useTranslations("Flows.builder.form");
  const cfg = node.config;
  switch (node.node_type) {
    case "start":
      return (
        <NextNodeRow
          value={(cfg as { next_node_key?: string }).next_node_key ?? ""}
          currentKey={node.node_key}
          onChange={(v) => onUpdateConfig({ next_node_key: v })}
          label={t("advancesTo")}
        />
      );

    case "send_message":
      return (
        <>
          <TextRow
            label={t("textToCustomer")}
            value={(cfg as { text?: string }).text ?? ""}
            onChange={(v) => onUpdateConfig({ text: v })}
            rows={3}
            answersBefore={node.node_key}
          />
          <NextNodeRow
            value={(cfg as { next_node_key?: string }).next_node_key ?? ""}
            currentKey={node.node_key}
            onChange={(v) => onUpdateConfig({ next_node_key: v })}
            label={t("advancesTo")}
          />
        </>
      );

    case "send_buttons":
      return (
        <SendButtonsForm
          cfg={cfg as SendButtonsCfg}
          currentKey={node.node_key}
          onUpdateConfig={onUpdateConfig}
          t={t}
        />
      );

    case "send_list":
      return (
        <SendListForm
          cfg={cfg as SendListCfg}
          currentKey={node.node_key}
          onUpdateConfig={onUpdateConfig}
          t={t}
        />
      );

    case "send_media":
      return (
        <SendMediaForm
          cfg={cfg as SendMediaCfg}
          currentKey={node.node_key}
          onUpdateConfig={onUpdateConfig}
          t={t}
        />
      );

    case "collect_input":
      return (
        <CollectInputForm
          cfg={cfg as Partial<CollectInputNodeConfig>}
          currentKey={node.node_key}
          onUpdateConfig={onUpdateConfig}
          t={t}
        />
      );

    case "condition":
      return (
        <ConditionForm
          cfg={cfg as ConditionCfg}
          currentKey={node.node_key}
          onUpdateConfig={onUpdateConfig}
          t={t}
        />
      );

    case "set_tag":
      return (
        <SetTagForm
          cfg={cfg as SetTagCfg}
          currentKey={node.node_key}
          onUpdateConfig={onUpdateConfig}
          t={t}
        />
      );

    case "handoff":
      return (
        <HandoffForm
          cfg={cfg as HandoffNodeConfig}
          currentKey={node.node_key}
          onUpdateConfig={onUpdateConfig}
          t={t}
        />
      );

    case "end":
      return (
        <p className="text-xs text-muted-foreground">
          {t("endNodeHelp")}
        </p>
      );
  }
}

// ============================================================
// send_buttons
// ============================================================

interface SendButtonsCfg {
  text?: string;
  footer_text?: string;
  buttons?: Array<{ reply_id: string; title: string; next_node_key: string }>;
}

function SendButtonsForm({
  cfg,
  currentKey,
  onUpdateConfig,
  t,
}: {
  cfg: SendButtonsCfg;
  currentKey: string;
  onUpdateConfig: (patch: Record<string, unknown>) => void;
  t: ReturnType<typeof useTranslations>;
}) {
  const buttons = cfg.buttons ?? [];
  const updateButton = (
    idx: number,
    patch: Partial<NonNullable<SendButtonsCfg["buttons"]>[number]>,
  ) => {
    onUpdateConfig({
      buttons: buttons.map((b, i) => (i === idx ? { ...b, ...patch } : b)),
    });
  };
  const addButton = () =>
    onUpdateConfig({
      buttons: [
        ...buttons,
        {
          reply_id: freeId("btn", buttons),
          title: t("defaultOptionTitle"),
          next_node_key: "",
        },
      ],
    });
  const removeButton = (idx: number) =>
    onUpdateConfig({ buttons: buttons.filter((_, i) => i !== idx) });

  return (
    <>
      <TextRow
        label={t("bodyText")}
        value={cfg.text ?? ""}
        onChange={(v) => onUpdateConfig({ text: v })}
        rows={3}
        answersBefore={currentKey}
      />
      <TextRow
        label={t("footerText")}
        value={cfg.footer_text ?? ""}
        onChange={(v) => onUpdateConfig({ footer_text: v })}
      />
      <div>
        <div className="mb-2 flex items-center justify-between">
          <label className="text-xs text-muted-foreground">
            {t("buttonsHelp")}
          </label>
        </div>
        <div className="flex flex-col gap-3">
          {buttons.map((b, i) => (
            <div
              key={i}
              className="grid grid-cols-[1fr_auto] gap-2 rounded-md border border-border bg-muted/40 p-3"
            >
              <Input
                value={b.title}
                onChange={(e) => updateButton(i, { title: e.target.value })}
                placeholder={t("optionTitlePlaceholder")}
                className="bg-muted"
                maxLength={20}
              />
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("removeOption")}
                onClick={() => removeButton(i)}
                className="text-red-400 hover:bg-red-500/10 hover:text-red-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
              <StepSelect
                value={b.next_node_key}
                excludeKey={currentKey}
                onChange={(v) => updateButton(i, { next_node_key: v })}
                label={t("advancesTo")}
                placeholder={t("nextNodePlaceholder")}
                className="col-span-2"
              />
            </div>
          ))}
        </div>
        {buttons.length < 3 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={addButton}
            className="mt-2"
          >
            <Plus className="h-3.5 w-3.5" />
            {t("addButton")}
          </Button>
        )}
      </div>
    </>
  );
}

// ============================================================
// send_list
// ============================================================

interface SendListCfg {
  text?: string;
  button_label?: string;
  footer_text?: string;
  sections?: Array<{
    title?: string;
    rows: Array<{
      reply_id: string;
      title: string;
      description?: string;
      next_node_key: string;
    }>;
  }>;
}

function SendListForm({
  cfg,
  currentKey,
  onUpdateConfig,
  t,
}: {
  cfg: SendListCfg;
  currentKey: string;
  onUpdateConfig: (patch: Record<string, unknown>) => void;
  t: ReturnType<typeof useTranslations>;
}) {
  const sections = cfg.sections ?? [];
  const totalRows = sections.reduce((sum, s) => sum + s.rows.length, 0);

  const updateSection = (
    sIdx: number,
    patch: Partial<NonNullable<SendListCfg["sections"]>[number]>,
  ) => {
    onUpdateConfig({
      sections: sections.map((s, i) =>
        i === sIdx ? { ...s, ...patch } : s,
      ),
    });
  };
  const addSection = () =>
    onUpdateConfig({
      sections: [
        ...sections,
        {
          title: "",
          rows: [
            {
              reply_id: freeId("row", sections.flatMap((x) => x.rows)),
              title: t("optionN", { n: totalRows + 1 }),
              next_node_key: "",
            },
          ],
        },
      ],
    });
  const removeSection = (sIdx: number) =>
    onUpdateConfig({ sections: sections.filter((_, i) => i !== sIdx) });
  const updateRow = (
    sIdx: number,
    rIdx: number,
    patch: Partial<
      NonNullable<SendListCfg["sections"]>[number]["rows"][number]
    >,
  ) => {
    onUpdateConfig({
      sections: sections.map((s, i) =>
        i === sIdx
          ? {
              ...s,
              rows: s.rows.map((r, j) => (j === rIdx ? { ...r, ...patch } : r)),
            }
          : s,
      ),
    });
  };
  const addRow = (sIdx: number) =>
    onUpdateConfig({
      sections: sections.map((s, i) =>
        i === sIdx
          ? {
              ...s,
              rows: [
                ...s.rows,
                {
                  reply_id: freeId("row", sections.flatMap((x) => x.rows)),
                  title: t("optionN", { n: totalRows + 1 }),
                  next_node_key: "",
                },
              ],
            }
          : s,
      ),
    });
  const removeRow = (sIdx: number, rIdx: number) =>
    onUpdateConfig({
      sections: sections.map((s, i) =>
        i === sIdx ? { ...s, rows: s.rows.filter((_, j) => j !== rIdx) } : s,
      ),
    });

  return (
    <>
      <TextRow
        label={t("bodyText")}
        value={cfg.text ?? ""}
        onChange={(v) => onUpdateConfig({ text: v })}
        rows={3}
        answersBefore={currentKey}
      />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <TextRow
          label={t("buttonLabel")}
          value={cfg.button_label ?? ""}
          onChange={(v) => onUpdateConfig({ button_label: v })}
        />
        <TextRow
          label={t("footerText")}
          value={cfg.footer_text ?? ""}
          onChange={(v) => onUpdateConfig({ footer_text: v })}
        />
      </div>

      <div className="mt-2">
        <label className="mb-2 block text-xs text-muted-foreground">
          {t("rowsHelp")}
        </label>
        {sections.map((section, sIdx) => (
          <div
            key={sIdx}
            className="mb-3 rounded-md border border-border bg-muted/40 p-3"
          >
            <div className="mb-2 flex items-center gap-2">
              <Input
                value={section.title ?? ""}
                onChange={(e) =>
                  updateSection(sIdx, { title: e.target.value })
                }
                placeholder={t("sectionTitlePlaceholder", { count: sIdx + 1 })}
                className="bg-muted text-xs"
              />
              {sections.length > 1 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => removeSection(sIdx)}
                  className="shrink-0 text-red-400 hover:bg-red-500/10 hover:text-red-300"
                  aria-label={t("removeSection")}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
            {section.rows.map((row, rIdx) => (
              <div
                key={rIdx}
                className="mb-3 grid grid-cols-[1fr_auto] gap-2"
              >
                <Input
                  value={row.title}
                  onChange={(e) =>
                    updateRow(sIdx, rIdx, { title: e.target.value })
                  }
                  placeholder={t("rowTitlePlaceholder")}
                  className="bg-muted"
                  maxLength={24}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("removeOption")}
                  onClick={() => removeRow(sIdx, rIdx)}
                  className="text-red-400 hover:bg-red-500/10 hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
                <StepSelect
                  value={row.next_node_key}
                  excludeKey={currentKey}
                  onChange={(v) => updateRow(sIdx, rIdx, { next_node_key: v })}
                  label={t("advancesTo")}
                  placeholder={t("nextNodePlaceholder")}
                  className="col-span-2"
                />
              </div>
            ))}
            {totalRows < 10 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => addRow(sIdx)}
                className="mt-1"
              >
                <Plus className="h-3.5 w-3.5" />
                {t("addRow")}
              </Button>
            )}
          </div>
        ))}
        {/* WhatsApp's interactive-list spec caps sections at 10. Group rows
            by category (Billing / Support / Sales etc.) to give customers a
            scannable menu. */}
        {sections.length < 10 && (
          <Button variant="outline" size="sm" onClick={addSection}>
            <Plus className="h-3.5 w-3.5" />
            {t("addSection")}
          </Button>
        )}
      </div>
    </>
  );
}

// ============================================================
// condition
// ============================================================

interface ConditionCfg {
  subject?: "var" | "tag" | "contact_field";
  subject_key?: string;
  operator?: "equals" | "contains" | "present" | "absent";
  value?: string;
  true_next?: string;
  false_next?: string;
}

function ConditionForm({
  cfg,
  currentKey,
  onUpdateConfig,
  t,
}: {
  cfg: ConditionCfg;
  currentKey: string;
  onUpdateConfig: (patch: Record<string, unknown>) => void;
  t: ReturnType<typeof useTranslations>;
}) {
  const { tags, steps } = useFlowEditor();
  const tContact = useTranslations("Contacts.detailView");
  const subject = cfg.subject ?? "var";
  const operator = cfg.operator ?? "equals";
  const choices =
    subject === "tag"
      ? tags.map((x) => ({ value: x.id, label: x.name }))
      : subject === "contact_field"
        ? ["name", "email", "phone", "company"].map((f) => ({ value: f, label: tContact(f) }))
        : steps
            .filter((n) => n.node_type === "collect_input")
            .map((n) => ({
              value: String(n.config.var_key),
              label: truncate(String(n.config.prompt_text || n.config.var_key), 50),
            }));

  return (
    <>
      <SelectRow
        label={t("ifLabel")}
        value={subject}
        options={[
          { value: "var", label: t("capturedVariable") },
          { value: "tag", label: t("contactHasTag") },
          { value: "contact_field", label: t("contactField") },
        ]}
        onChange={(v) =>
          onUpdateConfig({
            subject: v,
            subject_key: "",
            // A lead has a tag or not; there is nothing to compare.
            operator: v === "tag" ? "present" : operator,
          })
        }
      />
      <SelectRow
        label={subject === "var" ? t("varName") : subject === "tag" ? t("tagLabel") : t("fieldLabel")}
        value={cfg.subject_key ?? ""}
        options={choices}
        onChange={(v) => onUpdateConfig({ subject_key: v })}
        placeholder={
          choices.length === 0
            ? t(subject === "tag" ? "noTags" : "noQuestions")
            : t(subject === "tag" ? "pickTag" : "pickField")
        }
      />
      {subject !== "tag" && (
        <SelectRow
          label={t("operatorLabel")}
          value={operator}
          options={[
            { value: "equals", label: t("equals") },
            { value: "contains", label: t("contains") },
            { value: "present", label: t("isPresent") },
            { value: "absent", label: t("isAbsent") },
          ]}
          onChange={(v) => onUpdateConfig({ operator: v })}
        />
      )}
      {subject !== "tag" && (operator === "equals" || operator === "contains") && (
        <TextRow
          label={t("valueLabel")}
          value={cfg.value ?? ""}
          onChange={(v) => onUpdateConfig({ value: v })}
        />
      )}
      <NextNodeRow
        value={cfg.true_next ?? ""}
        currentKey={currentKey}
        onChange={(v) => onUpdateConfig({ true_next: v })}
        label={t("ifTrueAdvance")}
      />
      <NextNodeRow
        value={cfg.false_next ?? ""}
        currentKey={currentKey}
        onChange={(v) => onUpdateConfig({ false_next: v })}
        label={t("ifFalseAdvance")}
      />
    </>
  );
}

// ============================================================
// collect_input
// ============================================================

function CollectInputForm({
  cfg,
  currentKey,
  onUpdateConfig,
  t,
}: {
  cfg: Partial<CollectInputNodeConfig>;
  currentKey: string;
  onUpdateConfig: (patch: Record<string, unknown>) => void;
  t: ReturnType<typeof useTranslations>;
}) {
  const { fields } = useFlowEditor();
  const tContact = useTranslations("Contacts.detailView");
  const check = cfg.validation ?? "any";
  return (
    <>
      <TextRow
        label={t("promptToCustomer")}
        value={cfg.prompt_text ?? ""}
        onChange={(v) => onUpdateConfig({ prompt_text: v })}
        rows={2}
        answersBefore={currentKey}
      />
      <div className="grid grid-cols-2 gap-3">
        <SelectRow
          label={t("answerType")}
          value={check}
          options={(["any", "email", "phone", "number"] as const).map((v) => ({
            value: v,
            label: t(`answerTypes.${v}`),
          }))}
          onChange={(v) => onUpdateConfig({ validation: v })}
        />
        <SelectRow
          label={t("saveTo")}
          value={cfg.save_to || "none"}
          options={[
            { value: "none", label: t("saveNowhere") },
            ...["name", "email", "company"].map((f) => ({ value: f, label: tContact(f) })),
            ...fields.map((f) => ({ value: `custom:${f.id}`, label: f.field_name })),
          ]}
          onChange={(v) =>
            onUpdateConfig({
              save_to: v === "none" ? "" : v,
              ...(v === "email" ? { validation: "email" } : {}),
            })
          }
        />
      </div>
      {check !== "any" && (
        <TextRow
          label={t("retryLabel")}
          value={cfg.retry_text ?? ""}
          placeholder={retryText({ validation: check } as CollectInputNodeConfig)}
          onChange={(v) => onUpdateConfig({ retry_text: v })}
          rows={2}
        />
      )}
      <NextNodeRow
        value={cfg.next_node_key ?? ""}
        currentKey={currentKey}
        onChange={(v) => onUpdateConfig({ next_node_key: v })}
        label={t("advanceAfterCapture")}
      />
    </>
  );
}

// ============================================================
// handoff
// ============================================================

function HandoffForm({
  cfg,
  currentKey,
  onUpdateConfig,
  t,
}: {
  cfg: HandoffNodeConfig;
  currentKey: string;
  onUpdateConfig: (patch: Record<string, unknown>) => void;
  t: ReturnType<typeof useTranslations>;
}) {
  const { members } = useFlowEditor();
  return (
    <>
      <SelectRow
        label={t("giveTo")}
        value={cfg.assign_to || "team"}
        options={[
          { value: "team", label: t("anyoneInTeam") },
          ...members
            .filter((m) => canTakeLeads(m) || m.user_id === cfg.assign_to)
            .map((m) => ({ value: m.user_id, label: memberName(m) })),
        ]}
        onChange={(v) => onUpdateConfig({ assign_to: v === "team" ? undefined : v })}
      />
      <TextRow
        label={t("internalNote")}
        value={cfg.note ?? ""}
        onChange={(v) => onUpdateConfig({ note: v })}
        rows={2}
        answersBefore={currentKey}
      />
      <p className="text-xs text-muted-foreground">{t("handoffHelp")}</p>
    </>
  );
}

// ============================================================
// set_tag
// ============================================================

interface SetTagCfg {
  mode?: "add" | "remove";
  tag_id?: string;
  next_node_key?: string;
}

function SetTagForm({
  cfg,
  currentKey,
  onUpdateConfig,
  t,
}: {
  cfg: SetTagCfg;
  currentKey: string;
  onUpdateConfig: (patch: Record<string, unknown>) => void;
  t: ReturnType<typeof useTranslations>;
}) {
  const { tags } = useFlowEditor();
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <SelectRow
          label={t("actionLabel")}
          value={cfg.mode ?? "add"}
          options={[
            { value: "add", label: t("addTag") },
            { value: "remove", label: t("removeTag") },
          ]}
          onChange={(v) => onUpdateConfig({ mode: v })}
        />
        <SelectRow
          label={t("tagLabel")}
          value={cfg.tag_id ?? ""}
          options={tags.map((x) => ({ value: x.id, label: x.name }))}
          onChange={(v) => onUpdateConfig({ tag_id: v })}
          placeholder={t(tags.length === 0 ? "noTags" : "pickTag")}
        />
      </div>
      {tags.length === 0 && (
        <Link href="/settings?tab=tags" className="text-xs text-primary hover:underline">
          {t("makeTags")}
        </Link>
      )}
      <NextNodeRow
        value={cfg.next_node_key ?? ""}
        currentKey={currentKey}
        onChange={(v) => onUpdateConfig({ next_node_key: v })}
        label={t("thenAdvanceTo")}
      />
    </>
  );
}

// ============================================================
// send_media
// ============================================================

interface SendMediaCfg {
  media_type?: "image" | "video" | "document";
  media_url?: string;
  caption?: string;
  filename?: string;
  next_node_key?: string;
}

// Mirrors the bucket's allowed_mime_types from migration 016. Kept in
// sync with the storage policy so the picker rejects unsupported files
// before they hit the network rather than failing with a confusing
// Supabase RLS / mime-type error.
const MEDIA_ACCEPT: Record<NonNullable<SendMediaCfg["media_type"]>, string> = {
  image: "image/png,image/jpeg,image/webp",
  video: "video/mp4,video/3gpp",
  document:
    "application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation,text/plain",
};

const FLOW_MEDIA_BUCKET = "flow-media" as const;

function SendMediaForm({
  cfg,
  currentKey,
  onUpdateConfig,
  t,
}: {
  cfg: SendMediaCfg;
  currentKey: string;
  onUpdateConfig: (patch: Record<string, unknown>) => void;
  t: ReturnType<typeof useTranslations>;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const mediaType = cfg.media_type ?? "image";
  const isDocument = mediaType === "document";
  const displayName =
    cfg.filename ||
    (cfg.media_url ? cfg.media_url.split("/").pop() ?? "" : "");

  const handleFile = useCallback(
    async (file: File) => {
      if (file.size > MEDIA_MAX_BYTES) {
        toast.error(
          t("fileTooLarge", { size: (file.size / 1024 / 1024).toFixed(1) }),
        );
        return;
      }
      setUploading(true);
      try {
        // Account-scoped upload (path `account-<id>/...`) — see
        // uploadAccountMedia + migration 020's flow-media RLS policy.
        const { mediaUrl } = await uploadAccountMedia(FLOW_MEDIA_BUCKET, file);
        // Patch all fields in one call so the form doesn't re-render
        // with a half-uploaded state.
        onUpdateConfig({
          media_url: mediaUrl,
          filename: file.name,
        });
        toast.success(t("fileUploaded"));
      } catch (err) {
        const msg = err instanceof Error ? err.message : t("uploadFailed");
        toast.error(msg);
      } finally {
        setUploading(false);
      }
    },
    [onUpdateConfig, t],
  );

  const handleClear = () => {
    onUpdateConfig({ media_url: "", filename: "" });
  };

  return (
    <>
      <div>
        <label className="mb-1 block text-xs text-muted-foreground">{t("mediaTypeLabel")}</label>
        <Select
          value={mediaType}
          onValueChange={(v) => {
            // Changing type clears the existing file — the bucket
            // accepts different MIME sets per type and a previously
            // uploaded PDF can't be sent as an image.
            onUpdateConfig({
              media_type: v as NonNullable<SendMediaCfg["media_type"]>,
              media_url: "",
              filename: "",
            });
          }}
        >
          <SelectTrigger className="bg-muted">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="image">{t("imageLabel")}</SelectItem>
            <SelectItem value="video">{t("videoLabel")}</SelectItem>
            <SelectItem value="document">
              {t("documentLabel")}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div>
        <label className="mb-1 block text-xs text-muted-foreground">{t("fileLabel")}</label>
        {cfg.media_url ? (
          <div className="flex items-center gap-2 rounded-md border border-border bg-muted px-3 py-2 text-xs">
            <Paperclip className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
            <a
              href={cfg.media_url}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 flex-1 truncate text-foreground hover:text-cyan-300"
              title={displayName || cfg.media_url}
            >
              {displayName || cfg.media_url}
            </a>
            <button
              type="button"
              onClick={handleClear}
              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={t("removeFile")}
              disabled={uploading}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-border bg-card px-3 py-4 text-xs text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
          >
            {uploading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {t("uploading")}
              </>
            ) : (
              <>
                <Upload className="h-3.5 w-3.5" />
                {t("clickToUpload")}
              </>
            )}
          </button>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept={MEDIA_ACCEPT[mediaType]}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleFile(f);
            // Reset so picking the same file twice still fires onChange.
            e.target.value = "";
          }}
        />
      </div>

      <TextRow
        label={t("captionLabel")}
        value={cfg.caption ?? ""}
        onChange={(v) => onUpdateConfig({ caption: v })}
        rows={2}
      />

      {isDocument && (
        <div>
          <label className="mb-1 block text-xs text-muted-foreground">
            {t("filenameLabel")}
          </label>
          <Input
            value={cfg.filename ?? ""}
            onChange={(e) => onUpdateConfig({ filename: e.target.value })}
            placeholder={t("filenamePlaceholder")}
            className="bg-muted text-xs"
          />
        </div>
      )}

      <NextNodeRow
        value={cfg.next_node_key ?? ""}
        currentKey={currentKey}
        onChange={(v) => onUpdateConfig({ next_node_key: v })}
        label={t("advanceAfterSending")}
      />
    </>
  );
}
