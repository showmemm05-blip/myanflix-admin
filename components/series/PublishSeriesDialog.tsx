"use client";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { useLanguage } from "@/lib/context/language-context";

interface PublishSeriesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  loading: boolean;
  onSeriesAndEpisodes: () => void;
  onSeriesOnly: () => void;
}

/** Publishing a show that has ready episodes: with them, or the show alone. */
export function PublishSeriesDialog({
  open,
  onOpenChange,
  title,
  description,
  loading,
  onSeriesAndEpisodes,
  onSeriesOnly,
}: PublishSeriesDialogProps) {
  const { t } = useLanguage();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>
            {description} {t.series.manage.publishChoose}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {/* Stacked: the longest choice does not fit beside the other two. */}
        <AlertDialogFooter className="flex-col sm:flex-col">
          <Button disabled={loading} onClick={onSeriesAndEpisodes}>
            {loading && <Loader2 className="size-4 animate-spin" />}
            {t.series.manage.publishWithEpisodes}
          </Button>
          <Button variant="outline" disabled={loading} onClick={onSeriesOnly}>
            {t.series.manage.publishEpisodesOnly}
          </Button>
          <AlertDialogCancel variant="ghost" disabled={loading}>
            {t.common.cancel}
          </AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
