import { useRef, type ChangeEvent } from "react";
import { Camera, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
const ACCEPT = IMAGE_TYPES.join(",");
export const IMAGE_LIMIT = 5 * 1024 * 1024;

export function ImagePickerButtons({
  onPick, onInvalid, disabled,
}: {
  onPick: (file: File) => void;
  onInvalid: (message: string) => void;
  disabled?: boolean;
}) {
  const gallery = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file || disabled) return;
    if (!IMAGE_TYPES.includes(file.type) || file.size === 0 || file.size > IMAGE_LIMIT) {
      onInvalid("Choose a JPEG, PNG, WebP, HEIC or HEIF image up to 5 MB.");
      return;
    }
    onPick(file);
  };

  return (
    <div className="flex shrink-0 gap-1">
      <input hidden type="file" aria-label="Image picker" ref={gallery} accept={ACCEPT} onChange={pick} disabled={disabled} />
      <input hidden type="file" aria-label="Camera image picker" ref={camera} accept={ACCEPT} capture="environment" onChange={pick} disabled={disabled} />
      <Button type="button" variant="ghost" size="icon" aria-label="Attach an image"
        className="h-9 w-9 rounded-full text-muted-foreground hover:text-foreground"
        disabled={disabled} onClick={() => gallery.current?.click()}>
        <Paperclip className="h-4 w-4" />
      </Button>
      <Button type="button" variant="ghost" size="icon" aria-label="Take or choose a photo"
        title="Opens the camera on supported devices, otherwise the image picker"
        className="h-9 w-9 rounded-full text-muted-foreground hover:text-foreground"
        disabled={disabled} onClick={() => camera.current?.click()}>
        <Camera className="h-4 w-4" />
      </Button>
    </div>
  );
}
