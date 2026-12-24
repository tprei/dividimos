import { AnimatePresence, motion } from "framer-motion";
import { Check, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import type { ProfileEditor } from "@/account/ui/profile/use-profile-editor";

interface ProfileEditFormProps {
  editor: ProfileEditor;
}

export function ProfileEditForm({ editor }: ProfileEditFormProps) {
  const {
    editingProfile,
    nameInput,
    handleInput,
    profileError,
    isSavingProfile,
    setNameInput,
    setHandleInput,
    setProfileError,
    setEditingProfile,
    handleSaveProfile,
  } = editor;

  return (
    <AnimatePresence>
      {editingProfile && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          className="mt-4 overflow-hidden rounded-2xl border bg-card p-4 space-y-3"
        >
          <div className="space-y-1">
            <Label htmlFor="profile-name" className="text-xs font-medium">
              Nome
            </Label>
            <Input
              id="profile-name"
              value={nameInput}
              onChange={(e) => {
                setNameInput(e.target.value);
                setProfileError("");
              }}
              placeholder="Seu nome"
              autoFocus
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="profile-handle" className="text-xs font-medium">
              Handle (@)
            </Label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                @
              </span>
              <Input
                id="profile-handle"
                className="pl-7"
                value={handleInput}
                onChange={(e) => {
                  setHandleInput(e.target.value.replace(/^@/, ""));
                  setProfileError("");
                }}
                placeholder="seu_usuario"
              />
            </div>
          </div>

          {profileError && (
            <p className="text-xs text-destructive">{profileError}</p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditingProfile(false);
                setProfileError("");
              }}
              disabled={isSavingProfile}
              className="gap-1"
            >
              <X className="h-3.5 w-3.5" />
              Cancelar
            </Button>
            <Button
              size="sm"
              onClick={handleSaveProfile}
              disabled={!nameInput.trim() || !handleInput.trim()}
              pending={isSavingProfile}
              pendingLabel="Salvando…"
              className="gap-1"
            >
                  <Check className="h-3.5 w-3.5" />
                  Salvar
            </Button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
