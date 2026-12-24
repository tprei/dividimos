import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { useCallback } from "react";

const mockReadGroupPhoto = vi.hoisted(() => vi.fn());

vi.mock("@/groups/application/group-profile", () => ({
  readGroupPhoto: mockReadGroupPhoto,
}));

function MockNextImage(props: Record<string, unknown>) {
  const { fill, unoptimized, onError, ref, ...rest } = props;
  void fill;
  void unoptimized;
  const ownRef = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img) return;
      if (typeof ref === "function") ref(img);
      if (onError) {
        // Next.js Image ownRef re-assigns img.src when onError is provided
        const attr = img.getAttribute("src");
        img.src = img.src;
        if (attr) img.setAttribute("src", attr);
      }
    },
    [onError, ref],
  );
  return (
    <img
      ref={ownRef}
      alt={typeof rest.alt === "string" ? rest.alt : ""}
      onError={onError as React.ReactEventHandler<HTMLImageElement>}
      {...rest}
    />
  );
}

vi.mock("next/image", () => ({
  default: MockNextImage,
}));

import { GroupAvatar } from "./group-avatar";

const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
let objectUrlCounter = 0;
const createObjectURL = vi.fn(() => `blob:http://localhost/group-photo-${++objectUrlCounter}`);
const revokeObjectURL = vi.fn();

beforeEach(() => {
  objectUrlCounter = 0;
  createObjectURL.mockReset();
  createObjectURL.mockImplementation(() => `blob:http://localhost/group-photo-${++objectUrlCounter}`);
  revokeObjectURL.mockReset();
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: revokeObjectURL,
  });
  mockReadGroupPhoto.mockReset();
  mockReadGroupPhoto.mockResolvedValue(new Blob(["jpeg"], { type: "image/jpeg" }));
});

afterEach(() => {
  if (originalCreateObjectURL) {
    Object.defineProperty(URL, "createObjectURL", originalCreateObjectURL);
  } else {
    Reflect.deleteProperty(URL, "createObjectURL");
  }
  if (originalRevokeObjectURL) {
    Object.defineProperty(URL, "revokeObjectURL", originalRevokeObjectURL);
  } else {
    Reflect.deleteProperty(URL, "revokeObjectURL");
  }
});

describe("GroupAvatar", () => {
  it("renders the fixed emoji as an accessible group image", () => {
    render(
      <GroupAvatar
        name="Viagem"
        groupId="group-1"
        avatar={{ kind: "emoji", emoji: "✈️" }}
      />,
    );

    expect(screen.getByRole("img", { name: "Viagem" })).toHaveTextContent("✈️");
  });

  it("uses initials without a saved avatar", () => {
    render(<GroupAvatar name="Viagem" groupId="group-1" avatar={{ kind: "initials" }} />);

    expect(screen.getByText("VI")).toBeInTheDocument();
  });

  it("falls back after a broken photo and resets for a new photo id", async () => {
    const { rerender } = render(
      <GroupAvatar name="Viagem" groupId="group-1" avatar={{ kind: "photo", photoId: "photo-1" }} />,
    );
    const image = await screen.findByAltText("Viagem");
    expect(mockReadGroupPhoto).toHaveBeenCalledWith("group-1", "photo-1");
    expect(image).toHaveAttribute("src", "blob:http://localhost/group-photo-1");

    fireEvent.error(image);
    expect(screen.getByText("VI")).toBeInTheDocument();

    rerender(
      <GroupAvatar name="Viagem" groupId="group-1" avatar={{ kind: "photo", photoId: "photo-2" }} />,
    );
    const nextImage = await screen.findByAltText("Viagem");
    expect(mockReadGroupPhoto).toHaveBeenCalledWith("group-1", "photo-2");
    expect(nextImage).toHaveAttribute("src", "blob:http://localhost/group-photo-2");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/group-photo-1");
  });

  it("holds the same initials frame while reading and after an unavailable sealed photo", async () => {
    const reading = Promise.withResolvers<Blob | null>();
    mockReadGroupPhoto.mockReturnValueOnce(reading.promise);
    render(<GroupAvatar name="Viagem" groupId="group-1" avatar={{ kind: "photo", photoId: "photo-1" }} />);

    const initials = screen.getByRole("img", { name: "Viagem" });
    expect(initials).toHaveTextContent("VI");
    await act(async () => reading.resolve(null));
    expect(screen.getByRole("img", { name: "Viagem" })).toBe(initials);
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("keeps initials visible until the decoded image load callback", async () => {
    render(<GroupAvatar name="Viagem" groupId="group-1" avatar={{ kind: "photo", photoId: "photo-1" }} />);
    const image = await screen.findByAltText("Viagem");
    expect(screen.getByText("VI")).toBeInTheDocument();
    expect(image).toHaveClass("opacity-0");
    fireEvent.load(image);
    expect(image).toHaveClass("opacity-100");
    expect(image).not.toHaveClass("opacity-0");
  });

  it("shows an already-complete photo without a fade or loading pulse", async () => {
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    const width = vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(64);
    try {
      render(<GroupAvatar name="Viagem" groupId="group-1" avatar={{ kind: "photo", photoId: "photo-1" }} />);
      const image = await screen.findByAltText("Viagem");
      expect(image).toHaveClass("opacity-100");
      expect(image).not.toHaveClass("transition-opacity");
      expect(screen.getByText("VI")).not.toHaveClass("animate-pulse");
    } finally {
      complete.mockRestore();
      width.mockRestore();
    }
  });

  it("does not re-fetch or reassign img.src on parent re-renders when photo id is unchanged", async () => {
    const srcSpy = vi.spyOn(HTMLImageElement.prototype, "src", "set");
    try {
      const { rerender } = render(
        <GroupAvatar
          name="Viagem"
          groupId="group-1"
          avatar={{ kind: "photo", photoId: "photo-1" }}
        />,
      );
      await screen.findByAltText("Viagem");
      expect(mockReadGroupPhoto).toHaveBeenCalledTimes(1);
      expect(srcSpy).toHaveBeenCalled();
      srcSpy.mockClear();

      rerender(
        <GroupAvatar
          name="Viagem Atualizada"
          groupId="group-1"
          avatar={{ kind: "photo", photoId: "photo-1" }}
        />,
      );
      expect(mockReadGroupPhoto).toHaveBeenCalledTimes(1);
      expect(srcSpy).not.toHaveBeenCalled();
    } finally {
      srcSpy.mockRestore();
    }
  });

  it("revokes object URLs on photo change and unmount", async () => {
    const { rerender, unmount } = render(
      <GroupAvatar name="Viagem" groupId="group-1" avatar={{ kind: "photo", photoId: "photo-1" }} />,
    );
    await screen.findByAltText("Viagem");

    rerender(
      <GroupAvatar name="Viagem" groupId="group-1" avatar={{ kind: "photo", photoId: "photo-2" }} />,
    );
    await waitFor(() => {
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/group-photo-1");
    });
    await screen.findByAltText("Viagem");

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/group-photo-2");
  });
});
