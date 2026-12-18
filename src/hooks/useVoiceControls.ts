import { useState, useCallback } from 'react';
import { toast } from 'sonner';

export const useVoiceControls = (cancelSpeech: () => void) => {
  const [isTalking, setIsTalking] = useState(false);
  const [isVoiceEnabled, setIsVoiceEnabled] = useState(true);

  const toggleVoice = useCallback(() => {
    const newValue = !isVoiceEnabled;
    setIsVoiceEnabled(newValue);

    try {
      const savedSettings = localStorage.getItem("settings");
      if (savedSettings) {
        const settings = JSON.parse(savedSettings);
        settings.voiceEnabled = newValue;
        localStorage.setItem("settings", JSON.stringify(settings));
      }
    } catch (error) {
      console.error("Failed to update voice settings:", error);
    }

    if (isTalking) {
      cancelSpeech();
      setIsTalking(false);
    }

    toast.success(newValue ? "Voice enabled" : "Voice disabled");
  }, [isVoiceEnabled, isTalking, cancelSpeech]);

  return {
    setIsTalking,
    isTalking,
    isVoiceEnabled,
    setIsVoiceEnabled,
    toggleVoice
  };
};
