"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ClipboardList,
  Eye,
  FileCode2,
  FileSpreadsheet,
  MessagesSquare,
  RotateCcw,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { useAppStore } from "@/lib/placepro/store";
import { api } from "@/lib/placepro/api";
import type { Assessment } from "@/types";
import { PageHeader, SectionHeading } from "@/components/placepro/shared/page-header";
import { MiniBar, ScorePill, StatusBadge } from "@/components/placepro/shared/badges";
import { FilterSelect, SearchInput } from "@/components/placepro/shared/controls";
import { EmptyState, TableSkeleton } from "@/components/placepro/shared/states";
import { TablePagination, UserAvatar } from "@/components/placepro/shared/misc";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

/* ------------------------------------------------------------------ */
/* Assessments — listing, filtering and per-assessment drill-down       */
/* ------------------------------------------------------------------ */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Format a date or timestamp for display.
 */
function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`;
}

const TYPE_META: Record<Assessment["type"], { label: string; icon: LucideIcon }> = {
  exam: { label: "Exam", icon: FileCode2 },
  "mock-interview": { label: "Mock Interview", icon: MessagesSquare },
};

const PAGE_SIZE = 10;

/**
 * List assessments and provide review, detail, and rollback actions.
 */
export default function AssessmentsPage() {
  const { toast } = useToast();
  const assessments = useAppStore((s) => s.assessments);
  const batches = useAppStore((s) => s.batches);
  const students = useAppStore((s) => s.students);
  const importedSources = useAppStore((s) => s.importedSources);
  const navigate = useAppStore((s) => s.navigate);
  const markAssessmentReviewed = useAppStore((s) => s.markAssessmentReviewed);
  const rollbackAssessment = useAppStore((s) => s.rollbackAssessment);

  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [batchFilter, setBatchFilter] = useState("all");
  const [monthFilter, setMonthFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Assessment | null>(null);
  const [selectedDetails, setSelectedDetails] = useState<Assessment | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [rollbackTarget, setRollbackTarget] = useState<Assessment | null>(null);
  const [pendingAction, setPendingAction] = useState(false);

  /* simulated fetch so the table skeleton is visible */
  useEffect(() => {
    const t = window.setTimeout(() => setLoading(false), 500);
    return () => window.clearTimeout(t);
  }, []);

  const monthOptions = useMemo(() => {
    const keys = [...new Set(assessments.map((a) => a.date.slice(0, 7)))].sort().reverse();
    return keys.map((k) => ({
      value: k,
      label: `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`,
    }));
  }, [assessments]);

  const kpis = useMemo(() => {
    const exams = assessments.filter((a) => a.type === "exam").length;
    const mocks = assessments.filter((a) => a.type === "mock-interview").length;
    const evaluated = assessments.reduce((sum, assessment) => sum + (assessment.evaluatedCount ?? assessment.results.length), 0);
    return [
      { label: "Total assessments", value: assessments.length, icon: ClipboardList, hint: "Across all batches" },
      { label: "Exams", value: exams, icon: FileCode2, hint: "Contests and weekly tests" },
      { label: "Mock interviews", value: mocks, icon: MessagesSquare, hint: "Technical and HR rounds" },
      { label: "Students evaluated", value: evaluated, icon: UsersRound, hint: "Across all assessments" },
    ];
  }, [assessments]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assessments.filter(
      (a) =>
        (!q || a.name.toLowerCase().includes(q)) &&
        (typeFilter === "all" || a.type === typeFilter) &&
        (batchFilter === "all" || a.batch === batchFilter || (a as { batchId?: string }).batchId === batchFilter) &&
        (monthFilter === "all" || a.date.slice(0, 7) === monthFilter),
    );
  }, [assessments, query, typeFilter, batchFilter, monthFilter]);

  const hasActiveFilters =
    query.trim() !== "" || typeFilter !== "all" || batchFilter !== "all" || monthFilter !== "all";

  /* every filter change returns to the first page */
  /**
   * Update the assessment search query and reset pagination.
   */
  const onQueryChange = (v: string) => {
    setQuery(v);
    setPage(1);
  };
  /**
   * Update the assessment type filter and reset pagination.
   */
  const onTypeChange = (v: string) => {
    setTypeFilter(v);
    setPage(1);
  };
  /**
   * Update the assessment batch filter and reset pagination.
   */
  const onBatchChange = (v: string) => {
    setBatchFilter(v);
    setPage(1);
  };
  /**
   * Update the assessment month filter and reset pagination.
   */
  const onMonthChange = (v: string) => {
    setMonthFilter(v);
    setPage(1);
  };

  /**
   * Reset the current filters to their default values.
   */
  const resetFilters = () => {
    setQuery("");
    setTypeFilter("all");
    setBatchFilter("all");
    setMonthFilter("all");
    setPage(1);
  };

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const rows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  /* keep the open dialog in sync with store updates (e.g. mark reviewed) */
  const current = useMemo(
    () => {
      if (!selectedDetails) return null;
      const listItem = assessments.find((a) => a.id === selectedDetails.id);
      return { ...selectedDetails, reviewed: listItem?.reviewed ?? selectedDetails.reviewed };
    },
    [selectedDetails, assessments],
  );
  const source =
    current?.sourceId !== undefined
      ? importedSources.find((s) => s.id === current.sourceId)
      : undefined;

  /**
   * Mark the selected assessment as reviewed.
   */
  const handleMarkReviewed = async (a: Assessment) => {
    setPendingAction(true);
    try {
      await markAssessmentReviewed(a.id);
      toast({
      title: "Assessment reviewed",
      description: `“${a.name}” results are approved and now count towards student profiles.`,
    });
    } catch (error) {
      toast({ title: "Unable to mark assessment reviewed", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
    } finally { setPendingAction(false); }
  };

  /**
   * Roll back the selected assessment after confirmation.
   */
  const handleRollback = async () => {
    if (!rollbackTarget || pendingAction) return;
    setPendingAction(true);
    try {
      await rollbackAssessment(rollbackTarget.id);
      setRollbackTarget(null);
      setSelected(null);
      setSelectedDetails(null);
      toast({ title: "Assessment rolled back", description: "Imported results were removed and student scores recalculated. You can now upload a corrected spreadsheet." });
    } catch (error) {
      toast({ title: "Unable to roll back assessment", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
    } finally { setPendingAction(false); }
  };

  /**
   * Load and display details for the selected assessment.
   */
  const openDetails = async (assessment: Assessment) => {
    setSelected(assessment);
    setSelectedDetails(null);
    setDetailsLoading(true);
    try {
      const details = await api.assessment(assessment.id);
      // The API returns uploader metadata for assessment details; the page model
      // renders a display string, as it does for the assessment listing.
      const uploader = details.uploadedBy as unknown;
      setSelectedDetails({
        ...details,
        uploadedBy:
          typeof uploader === "object" && uploader !== null && "name" in uploader
            ? String((uploader as { name?: unknown }).name ?? "Trainer")
            : String(uploader ?? "Trainer"),
      });
    } catch (error) {
      toast({ title: "Unable to load assessment details", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
      setSelected(null);
    } finally {
      setDetailsLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Assessments"
        subtitle="Exams, coding contests and mock interviews conducted across batches."
        actions={
          <Button size="sm" className="h-9 bg-primary hover:bg-primary-hover" onClick={() => navigate("import")}>
            <FileSpreadsheet className="size-4" /> Import results
          </Button>
        }
      />

      {/* ------------------------------ KPI strip ------------------------------ */}
      <section aria-label="Assessment metrics" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <Card key={k.label} className="rounded-xl border-border bg-card p-4 shadow-none">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">{k.label}</p>
                <Icon className="size-4 shrink-0 text-primary" aria-hidden />
              </div>
              <p className="tabular mt-2 text-2xl font-semibold text-foreground">{k.value}</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">{k.hint}</p>
            </Card>
          );
        })}
      </section>

      {/* ------------------------------ filters ------------------------------ */}
      <Card className="rounded-xl border-border bg-card p-4 shadow-none">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <SearchInput
            value={query}
            onChange={onQueryChange}
            placeholder="Search by assessment name…"
            className="lg:max-w-xs"
          />
          <div className="flex flex-wrap items-center gap-3">
            <FilterSelect
              ariaLabel="Filter by type"
              value={typeFilter}
              onChange={onTypeChange}
              options={[
                { label: "Exam", value: "exam" },
                { label: "Mock Interview", value: "mock-interview" },
              ]}
              allLabel="All types"
              className="sm:w-40"
            />
            <FilterSelect
              ariaLabel="Filter by batch"
              value={batchFilter}
              onChange={onBatchChange}
              options={batches.map((b) => ({ label: b.name, value: b.name }))}
              allLabel="All batches"
              className="sm:w-44"
            />
            <FilterSelect
              ariaLabel="Filter by month"
              value={monthFilter}
              onChange={onMonthChange}
              options={monthOptions}
              allLabel="All months"
              className="sm:w-36"
            />
            {hasActiveFilters && (
              <Button variant="ghost" size="sm" className="h-9 gap-1.5 text-[13px] text-muted-foreground" onClick={resetFilters}>
                <RotateCcw className="size-3.5" /> Reset
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* ------------------------------ table ------------------------------ */}
      <Card className="overflow-hidden rounded-xl border-border bg-card p-0 shadow-none">
        <div className="border-b border-border/70 px-5 py-4">
          <SectionHeading
            title="All assessments"
            description={loading ? "Loading records…" : `${filtered.length} assessment${filtered.length === 1 ? "" : "s"} matching the current view`}
          />
        </div>

        {loading ? (
          <TableSkeleton rows={8} />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title={hasActiveFilters ? "No assessments match your filters" : "No assessments yet"}
            description={
              hasActiveFilters
                ? "Try adjusting the search terms or clearing the filters."
                : "Import a spreadsheet of results to create the first assessment record."
            }
            action={
              hasActiveFilters ? (
                <Button variant="outline" size="sm" className="h-9" onClick={resetFilters}>
                  <RotateCcw className="size-3.5" /> Reset filters
                </Button>
              ) : (
                <Button size="sm" className="h-9 bg-primary hover:bg-primary-hover" onClick={() => navigate("import")}>
                  <FileSpreadsheet className="size-4" /> Import results
                </Button>
              )
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-sm">
                <thead>
                  <tr className="border-b border-border/70 text-left text-xs text-muted-foreground">
                    <th className="py-2.5 pl-5 pr-2 font-medium">Assessment name</th>
                    <th className="px-2 py-2.5 font-medium">Type</th>
                    <th className="px-2 py-2.5 font-medium">Batch</th>
                    <th className="px-2 py-2.5 font-medium">Date</th>
                    <th className="px-2 py-2.5 font-medium">Students evaluated</th>
                    <th className="px-2 py-2.5 font-medium">Average score</th>
                    <th className="px-2 py-2.5 font-medium">Uploaded by</th>
                    <th className="px-2 py-2.5 font-medium">Status</th>
                    <th className="py-2.5 pl-2 pr-5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => {
                    const Icon = TYPE_META[a.type].icon;
                    const avg = a.averageScore ?? (a.results.length > 0
                      ? a.results.reduce((sum, r) => sum + r.percentage, 0) / a.results.length
                      : 0);
                    return (
                      <tr key={a.id} className="border-b border-border/50 transition-colors last:border-0 hover:bg-muted/60">
                        <td className="py-2.5 pl-5 pr-2">
                          <span className="flex items-center gap-2.5">
                            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                              <Icon className="size-3.5" aria-hidden />
                            </span>
                            <span className="font-semibold text-foreground">{a.name}</span>
                          </span>
                        </td>
                        <td className="px-2 py-2.5">
                          <StatusBadge tone={a.type === "exam" ? "info" : "warning"}>
                            {TYPE_META[a.type].label}
                          </StatusBadge>
                        </td>
                        <td className="px-2 py-2.5 text-[13px] text-foreground">{a.batch}</td>
                        <td className="px-2 py-2.5 text-[13px] text-muted-foreground">{formatDate(a.date)}</td>
                        <td className="tabular px-2 py-2.5 text-[13px] text-foreground">{a.evaluatedCount ?? a.results.length}</td>
                        <td className="px-2 py-2.5">
                          <MiniBar value={avg} width={52} />
                        </td>
                        <td className="px-2 py-2.5 text-[13px] text-muted-foreground">{a.uploadedBy}</td>
                        <td className="px-2 py-2.5">
                          {a.reviewed ? (
                            <StatusBadge tone="success">Reviewed</StatusBadge>
                          ) : (
                            <StatusBadge tone="warning">Needs review</StatusBadge>
                          )}
                        </td>
                        <td className="py-2.5 pl-2 pr-5">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 gap-1.5 px-2 text-[13px] text-primary"
                              onClick={() => void openDetails(a)}
                            >
                              <Eye className="size-3.5" /> View details
                            </Button>
                            {!a.reviewed && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 px-2.5 text-[13px]"
                                disabled={pendingAction}
                                onClick={() => void handleMarkReviewed(a)}
                              >
                                Mark reviewed
                              </Button>
                            )}
                            {a.canRollback && (
                              <Button variant="outline" size="sm" className="h-8 px-2.5 text-destructive" disabled={pendingAction} onClick={() => setRollbackTarget(a)}>
                                <RotateCcw className="size-3.5" /> Roll back
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={safePage}
              pageCount={pageCount}
              total={filtered.length}
              onPageChange={setPage}
            />
          </>
        )}
      </Card>

      {/* --------------------------- details dialog --------------------------- */}
      {selected && (
        <Dialog open onOpenChange={(open) => !open && (setSelected(null), setSelectedDetails(null))}>
          <DialogContent className="max-w-2xl gap-0 overflow-hidden p-0">
            {detailsLoading || !current ? (
              <div className="p-8 text-center text-sm text-muted-foreground">Loading assessment details…</div>
            ) : (
              <>
            <DialogHeader className="border-b border-border/70 px-5 py-4">
              <DialogTitle className="flex items-center gap-2.5 text-base">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  {(() => {
                    const TypeIcon = TYPE_META[current.type].icon;
                    return <TypeIcon className="size-3.5" aria-hidden />;
                  })()}
                </span>
                <span className="min-w-0 truncate">{current.name}</span>
              </DialogTitle>
              <DialogDescription className="mt-1">
                {current.results.length} student result{current.results.length === 1 ? "" : "s"} · sorted by score
              </DialogDescription>
            </DialogHeader>

            <div className="grid grid-cols-2 gap-x-6 gap-y-3 border-b border-border/70 px-5 py-3.5 sm:grid-cols-4">
              {[
                { label: "Type", value: TYPE_META[current.type].label },
                { label: "Batch", value: current.batch },
                { label: "Date", value: formatDate(current.date) },
                { label: "Uploaded by", value: current.uploadedBy },
              ].map((m) => (
                <div key={m.label} className="min-w-0">
                  <p className="text-[11px] text-muted-foreground">{m.label}</p>
                  <p className="mt-0.5 truncate text-[13px] font-medium text-foreground">{m.value}</p>
                </div>
              ))}
            </div>

            <div className="max-h-96 overflow-y-auto pp-scrollbar">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b border-border/70 text-left text-xs text-muted-foreground">
                    <th className="py-2.5 pl-5 pr-2 font-medium">Student</th>
                    <th className="px-2 py-2.5 font-medium">Roll number</th>
                    <th className="px-2 py-2.5 font-medium">Marks</th>
                    <th className="py-2.5 pl-2 pr-5 text-right font-medium">Score</th>
                  </tr>
                </thead>
                <tbody>
                  {[...current.results]
                    .sort((a, b) => b.percentage - a.percentage)
                    .map((r) => {
                      const matched = students.find((s) => s.id === r.studentId);
                      const displayName =
                        r.studentName && r.studentName !== r.studentId
                          ? r.studentName
                          : (matched?.name ?? "Student");
                      const rollNumber =
                        r.rollNumber && r.rollNumber !== r.studentId
                          ? r.rollNumber
                          : (matched?.rollNumber ?? "—");
                      return (
                        <tr key={r.studentId} className="border-b border-border/50 last:border-0 hover:bg-muted/60">
                          <td className="py-2.5 pl-5 pr-2">
                            <span className="flex items-center gap-2.5">
                              <UserAvatar name={displayName} size="sm" />
                              <span className="font-medium text-foreground">{displayName}</span>
                            </span>
                          </td>
                          <td className="tabular px-2 py-2.5 text-[13px] text-muted-foreground">
                            {rollNumber}
                          </td>
                          <td className="tabular px-2 py-2.5 text-[13px] text-foreground">
                            {r.marks}/{r.maxMarks}
                          </td>
                          <td className="py-2.5 pl-2 pr-5 text-right">
                            <ScorePill value={r.percentage} suffix="%" />
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            {current.sourceId && (
              <div className="flex items-start gap-2.5 border-t border-border/70 border-l-2 border-l-warning bg-warning-soft/40 px-5 py-3">
                <FileSpreadsheet className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                <p className="text-[13px] leading-relaxed text-foreground">
                  Imported from spreadsheet — original preserved
                  {source ? (
                    <span className="text-muted-foreground"> ({source.fileName}, {source.rowCount} rows)</span>
                  ) : null}
                </p>
              </div>
            )}
            <div className="flex justify-end gap-2 border-t border-border/70 px-5 py-3">
              {!current.reviewed && (
                <Button size="sm" disabled={pendingAction} onClick={() => void handleMarkReviewed(current)}>Mark reviewed</Button>
              )}
              {current.canRollback && (
                <Button variant="outline" size="sm" className="text-destructive" disabled={pendingAction} onClick={() => setRollbackTarget(current)}>
                  <RotateCcw className="size-3.5" /> Roll back assessment
                </Button>
              )}
            </div>
              </>
            )}
          </DialogContent>
        </Dialog>
      )}
      <Dialog open={rollbackTarget !== null} onOpenChange={(open) => { if (!open && !pendingAction) setRollbackTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Roll back assessment?</DialogTitle>
            <DialogDescription>
              Rolling back "{rollbackTarget?.name}" removes its results and associated feedback from student profiles and recalculates their scores. Pending student verification requests will be cancelled. The original spreadsheet data is preserved. Upload a corrected spreadsheet to replace these results.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={pendingAction} onClick={() => setRollbackTarget(null)}>Cancel</Button>
            <Button variant="destructive" disabled={pendingAction} onClick={() => void handleRollback()}>{pendingAction ? "Rolling back..." : "Roll back assessment"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
