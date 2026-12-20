"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  Character,
  CharacterId,
  CharacterQuestion,
  CharacterQuestionId,
  CharacterRole,
  EntityImage,
  LocationId,
} from "@/db/schemas";

interface CharacterFormState {
  name: string;
  role: CharacterRole;
  pronouns: string;
  aliasesInput: string;
  summary: string;
  description: string;
  personality: string;
  motivations: string;
  internalConflict: string;
  strengths: string;
  weaknesses: string;
  characterArcs: string;
  dialogueStyle: string;
  questions: Character["questions"];
  backstory: string;
  notes: string;
  linkedCharacterIds: CharacterId[];
  linkedLocationIds: LocationId[];
  images: EntityImage[];
}

type CharacterFormField = keyof CharacterFormState;

export function useCharacterForm(character: Character | undefined) {
  const [form, setFormState] = useState<CharacterFormState>({
    name: "",
    role: "supporting",
    pronouns: "",
    aliasesInput: "",
    summary: "",
    description: "",
    personality: "",
    motivations: "",
    internalConflict: "",
    strengths: "",
    weaknesses: "",
    characterArcs: "",
    dialogueStyle: "",
    questions: [],
    backstory: "",
    notes: "",
    linkedCharacterIds: [],
    linkedLocationIds: [],
    images: [],
  });

  useEffect(() => {
    if (character) {
      setFormState({
        name: character.name,
        role: character.role,
        pronouns: character.pronouns ?? "",
        aliasesInput: (character.aliases ?? []).join(", "),
        summary: character.summary ?? "",
        description: character.description ?? "",
        personality: character.personality ?? "",
        motivations: character.motivations ?? "",
        internalConflict: character.internalConflict ?? "",
        strengths: character.strengths ?? "",
        weaknesses: character.weaknesses ?? "",
        characterArcs: character.characterArcs ?? "",
        dialogueStyle: character.dialogueStyle ?? "",
        questions: character.questions ?? [],
        backstory: character.backstory ?? "",
        notes: character.notes ?? "",
        linkedCharacterIds: character.linkedCharacterIds ?? [],
        linkedLocationIds: character.linkedLocationIds ?? [],
        images: character.images ?? [],
      });
    }
  }, [character]);

  const isDirty = useMemo(() => {
    if (!character) return false;
    const charLinkedChars = character.linkedCharacterIds ?? [];
    const charLinkedLocs = character.linkedLocationIds ?? [];
    return (
      form.name !== character.name ||
      form.role !== character.role ||
      form.pronouns !== (character.pronouns ?? "") ||
      form.aliasesInput !== (character.aliases ?? []).join(", ") ||
      form.summary !== (character.summary ?? "") ||
      form.description !== (character.description ?? "") ||
      form.personality !== (character.personality ?? "") ||
      form.motivations !== (character.motivations ?? "") ||
      form.internalConflict !== (character.internalConflict ?? "") ||
      form.strengths !== (character.strengths ?? "") ||
      form.weaknesses !== (character.weaknesses ?? "") ||
      form.characterArcs !== (character.characterArcs ?? "") ||
      form.dialogueStyle !== (character.dialogueStyle ?? "") ||
      JSON.stringify(form.questions) !==
        JSON.stringify(character.questions ?? []) ||
      form.backstory !== (character.backstory ?? "") ||
      form.notes !== (character.notes ?? "") ||
      form.linkedCharacterIds.length !== charLinkedChars.length ||
      form.linkedCharacterIds.some((id, i) => id !== charLinkedChars[i]) ||
      form.linkedLocationIds.length !== charLinkedLocs.length ||
      form.linkedLocationIds.some((id, i) => id !== charLinkedLocs[i]) ||
      JSON.stringify(form.images) !== JSON.stringify(character.images ?? [])
    );
  }, [character, form]);

  function setField<K extends CharacterFormField>(
    field: K,
    value: CharacterFormState[K],
  ) {
    setFormState((prev) => ({ ...prev, [field]: value }));
  }

  const addLinkedCharacterId = useCallback((id: CharacterId) => {
    setFormState((prev) =>
      prev.linkedCharacterIds.includes(id)
        ? prev
        : { ...prev, linkedCharacterIds: [...prev.linkedCharacterIds, id] },
    );
  }, []);

  const removeLinkedCharacterId = useCallback((id: CharacterId) => {
    setFormState((prev) => ({
      ...prev,
      linkedCharacterIds: prev.linkedCharacterIds.filter((cid) => cid !== id),
    }));
  }, []);

  const addLinkedLocationId = useCallback((id: LocationId) => {
    setFormState((prev) =>
      prev.linkedLocationIds.includes(id)
        ? prev
        : { ...prev, linkedLocationIds: [...prev.linkedLocationIds, id] },
    );
  }, []);

  const removeLinkedLocationId = useCallback((id: LocationId) => {
    setFormState((prev) => ({
      ...prev,
      linkedLocationIds: prev.linkedLocationIds.filter((lid) => lid !== id),
    }));
  }, []);

  const addImage = useCallback((image: EntityImage) => {
    setFormState((prev) => ({
      ...prev,
      images: [...prev.images, image],
    }));
  }, []);

  const removeImage = useCallback((imageId: string) => {
    setFormState((prev) => ({
      ...prev,
      images: prev.images.filter((img) => img.id !== imageId),
    }));
  }, []);

  const setPrimaryImage = useCallback((imageId: string) => {
    setFormState((prev) => ({
      ...prev,
      images: prev.images.map((img) => ({
        ...img,
        isPrimary: img.id === imageId,
      })),
    }));
  }, []);

  const updateImage = useCallback(
    (imageId: string, patch: Partial<EntityImage>) => {
      setFormState((prev) => ({
        ...prev,
        images: prev.images.map((img) =>
          img.id === imageId ? { ...img, ...patch } : img,
        ),
      }));
    },
    [],
  );

  /** Appends a question with an empty answer and returns its id, or `null`
   *  when the text is blank or the character already has that question. */
  function addQuestion(question: string): CharacterQuestionId | null {
    const text = question.trim();
    if (!text || form.questions.some((q) => q.question.trim() === text)) {
      return null;
    }
    const id = crypto.randomUUID() as CharacterQuestionId;
    setFormState((prev) => ({
      ...prev,
      questions: [...prev.questions, { id, question: text, answer: "" }],
    }));
    return id;
  }

  const updateQuestion = useCallback(
    (
      id: CharacterQuestionId,
      patch: Partial<Pick<CharacterQuestion, "question" | "answer">>,
    ) => {
      setFormState((prev) => ({
        ...prev,
        questions: prev.questions.map((q) =>
          q.id === id ? { ...q, ...patch } : q,
        ),
      }));
    },
    [],
  );

  const removeQuestion = useCallback((id: CharacterQuestionId) => {
    setFormState((prev) => ({
      ...prev,
      questions: prev.questions.filter((q) => q.id !== id),
    }));
  }, []);

  function getUpdatePayload() {
    const aliases = form.aliasesInput
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean);
    const questions = form.questions.filter(
      (q) => q.question.trim() || q.answer.trim(),
    );
    return {
      name: form.name,
      role: form.role,
      pronouns: form.pronouns,
      aliases,
      summary: form.summary,
      description: form.description,
      personality: form.personality,
      motivations: form.motivations,
      internalConflict: form.internalConflict,
      strengths: form.strengths,
      weaknesses: form.weaknesses,
      characterArcs: form.characterArcs,
      dialogueStyle: form.dialogueStyle,
      questions,
      backstory: form.backstory,
      notes: form.notes,
      linkedCharacterIds: form.linkedCharacterIds,
      linkedLocationIds: form.linkedLocationIds,
      images: form.images,
    };
  }

  return {
    form,
    setField,
    isDirty,
    getUpdatePayload,
    addLinkedCharacterId,
    removeLinkedCharacterId,
    addLinkedLocationId,
    removeLinkedLocationId,
    addImage,
    removeImage,
    setPrimaryImage,
    updateImage,
    addQuestion,
    updateQuestion,
    removeQuestion,
  };
}
