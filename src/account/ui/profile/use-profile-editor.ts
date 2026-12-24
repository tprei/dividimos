"use client";

import { useState } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import toast from "react-hot-toast";
import { updateProfile } from "@/account/application/update-profile";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import type { Me } from "@/people/domain/person";

export interface ProfileEditorOptions {
  me: Me;
  aliveRef: RefObject<boolean>;
}

export interface ProfileEditor {
  editingProfile: boolean;
  nameInput: string;
  handleInput: string;
  profileError: string;
  isSavingProfile: boolean;
  setNameInput: Dispatch<SetStateAction<string>>;
  setHandleInput: Dispatch<SetStateAction<string>>;
  setProfileError: Dispatch<SetStateAction<string>>;
  setEditingProfile: Dispatch<SetStateAction<boolean>>;
  startEditProfile: () => void;
  handleSaveProfile: () => Promise<void>;
}

export function useProfileEditor({ me, aliveRef }: ProfileEditorOptions): ProfileEditor {
  const [editingProfile, setEditingProfile] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [handleInput, setHandleInput] = useState("");
  const [profileError, setProfileError] = useState("");
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  const startEditProfile = () => {
    setNameInput(me.name);
    setHandleInput(me.handle);
    setProfileError("");
    setEditingProfile(true);
  };

  const handleSaveProfile = async () => {
    const cleanName = nameInput.trim();
    const cleanHandle = handleInput.trim().replace(/^@/, "");
    if (!cleanName || !cleanHandle) return;

    setIsSavingProfile(true);
    setProfileError("");

    try {
      await updateProfile({ name: cleanName, handle: cleanHandle });
      if (!aliveRef.current) return;
      toast.success("Perfil atualizado");
      setEditingProfile(false);
    } catch (err) {
      if (!aliveRef.current) return;
      setProfileError(requestErrorMessage(err));
    } finally {
      if (aliveRef.current) {
        setIsSavingProfile(false);
      }
    }
  };

  return {
    editingProfile,
    nameInput,
    handleInput,
    profileError,
    isSavingProfile,
    setNameInput,
    setHandleInput,
    setProfileError,
    setEditingProfile,
    startEditProfile,
    handleSaveProfile,
  };
}
