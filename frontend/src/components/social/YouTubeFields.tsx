import { Youtube } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface YouTubeOptions {
  youtubeTitle: string;
  youtubePrivacy: "public" | "unlisted" | "private";
  youtubeMadeForKids: boolean;
}

export const youtubeOptions = (from?: Partial<YouTubeOptions> | null): YouTubeOptions => ({
  youtubeTitle: from?.youtubeTitle || "",
  youtubePrivacy: from?.youtubePrivacy || "public",
  youtubeMadeForKids: !!from?.youtubeMadeForKids,
});

/** Settings only YouTube needs; the caption and hashtags become the description and tags. */
export function YouTubeFields({
  value,
  onChange,
}: {
  value: YouTubeOptions;
  onChange: (v: YouTubeOptions) => void;
}) {
  return (
    <div className="space-y-3 border-2 border-black p-3">
      <p className="flex items-center gap-1.5 text-sm font-medium">
        <Youtube className="h-4 w-4 text-red-600" /> YouTube
      </p>
      <div>
        <Label htmlFor="yt-title">Video title</Label>
        <Input
          id="yt-title"
          className="mt-1"
          maxLength={100}
          value={value.youtubeTitle}
          onChange={(e) => onChange({ ...value, youtubeTitle: e.target.value })}
          placeholder="Leave empty to use the caption's first line"
        />
        <p className="mt-1 text-right text-[11px] text-muted-foreground">{value.youtubeTitle.length}/100</p>
      </div>
      <div>
        <Label htmlFor="yt-privacy">Who can watch</Label>
        <select
          id="yt-privacy"
          className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          value={value.youtubePrivacy}
          onChange={(e) =>
            onChange({ ...value, youtubePrivacy: e.target.value as YouTubeOptions["youtubePrivacy"] })
          }
        >
          <option value="public">Public</option>
          <option value="unlisted">Unlisted (anyone with the link)</option>
          <option value="private">Private</option>
        </select>
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <Checkbox
          checked={value.youtubeMadeForKids}
          onCheckedChange={(c) => onChange({ ...value, youtubeMadeForKids: c === true })}
        />
        This video is made for kids
      </label>
    </div>
  );
}
