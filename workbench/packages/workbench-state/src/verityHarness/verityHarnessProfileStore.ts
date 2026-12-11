import { createStore } from "zustand/vanilla";
import type { UserError } from "../types.js";
import {
    VERITY_HARNESS_PROFILE_PHOTO_SIZE,
    verityHarnessProfilePhotoError,
    verityHarnessProfilePhotoRead,
    verityHarnessProfilePhotoSourceCheck,
    verityHarnessProfilePhotoSourceError,
    type VerityHarnessProfilePhotoCodec,
    type VerityHarnessProfilePhotoCropRegion,
    type VerityHarnessProfilePhotoCropSource,
} from "./verityHarnessProfilePhoto.js";
import { verityHarnessUserError } from "./verityHarnessSupport.js";
import type { VerityHarnessAvatarImage } from "./verityHarnessTypes.js";

/** The one human identity this installation authors work as. */
export interface VerityHarnessProfile {
    readonly email: string;
    readonly name: string;
    readonly updatedAt: number;
    readonly photo?: VerityHarnessProfilePhoto;
}

/**
 * The stored photo. Its ThumbHash arrives with the profile; the bytes are read
 * separately, so `imageUrl` follows once they are in hand.
 */
export interface VerityHarnessProfilePhoto {
    readonly thumbhash: string;
    /** A local address for the photo's bytes, absent while they are still being read. */
    readonly imageUrl?: string;
}

export interface VerityHarnessProfileSource {
    /**
     * Reports the stored profile whenever it changes, or `undefined` while this
     * installation has never been given one.
     */
    subscribe(
        listener: (profile: VerityHarnessProfile | undefined) => void,
        onError: (error: unknown) => void,
    ): () => void;
}

export interface VerityHarnessProfileActions {
    profileSave(input: {
        readonly email: string;
        readonly name: string;
    }): Promise<VerityHarnessProfile>;
    /** Replaces the stored photo; the source reports the profile that results. */
    photoUpload(image: VerityHarnessAvatarImage): Promise<void>;
    /** Removes the stored photo; the source reports the profile that results. */
    photoRemove(): Promise<void>;
}

export interface VerityHarnessProfileSnapshot {
    /** The values in the fields, which are the stored ones until they are edited. */
    readonly email: string;
    readonly name: string;
    /** True while the fields differ from what is stored. */
    readonly dirty: boolean;
    readonly loading: boolean;
    readonly saving: boolean;
    /** The stored profile could not be read. */
    readonly error?: UserError;
    /** The last save was refused or failed. */
    readonly saveError?: string;
    /**
     * Whether a named profile is stored. A photo belongs to one — a team
     * member's first save is what creates them — so a photo can be added only
     * once this is true.
     */
    readonly saved: boolean;
    readonly photo?: VerityHarnessProfilePhoto;
    /**
     * The photo change in flight: a picked picture being opened for cropping,
     * a crop being encoded and sent, or the stored photo being removed.
     */
    readonly photoActivity?: "opening" | "uploading" | "removing";
    /** A picked picture being cropped; nothing is sent until the crop is confirmed. */
    readonly photoCrop?: VerityHarnessProfilePhotoCropView;
    /** Why the last photo change was refused or failed. */
    readonly photoError?: string;
}

/** The picture being cropped, as a surface draws it. */
export interface VerityHarnessProfilePhotoCropView {
    readonly imageUrl: string;
    /** Its size the right way up, in its own pixels. */
    readonly width: number;
    readonly height: number;
}

export interface VerityHarnessProfileStore {
    get(): VerityHarnessProfileSnapshot;
    subscribe(listener: () => void): () => void;
    displayNameUpdate(value: string): void;
    emailUpdate(value: string): void;
    /** Puts the fields back to what is stored. */
    profileRevert(): void;
    profileSave(): Promise<void>;
    /** Opens a picked file for cropping, refusing first what cannot be opened. */
    photoChoose(file: Blob): Promise<void>;
    /** Draws the chosen square, sends it as the new photo, and closes the crop once it is stored. */
    photoCropConfirm(region: VerityHarnessProfilePhotoCropRegion): Promise<void>;
    /** Closes the crop without sending anything. */
    photoCropCancel(): void;
    photoRemove(): Promise<void>;
    [Symbol.dispose](): void;
}

export interface VerityHarnessProfileStoreDeps {
    readonly source: VerityHarnessProfileSource;
    readonly actions: VerityHarnessProfileActions;
    readonly photoCodec: VerityHarnessProfilePhotoCodec;
}

const EMPTY: VerityHarnessProfileSnapshot = {
    dirty: false,
    email: "",
    loading: true,
    name: "",
    saved: false,
    saving: false,
};

const photoEqual = (
    left: VerityHarnessProfilePhoto | undefined,
    right: VerityHarnessProfilePhoto | undefined,
): boolean =>
    left === undefined || right === undefined
        ? left === right
        : left.thumbhash === right.thumbhash && left.imageUrl === right.imageUrl;

/**
 * The installation profile, edited in place: the snapshot's `name` and `email`
 * are what the fields show, and they follow the stored profile until the reader
 * changes one. Live for exactly as long as a surface is observing it.
 */
export function verityHarnessProfileStoreCreate(
    deps: VerityHarnessProfileStoreDeps,
): VerityHarnessProfileStore {
    const store = createStore<VerityHarnessProfileSnapshot>()(() => EMPTY);
    const listeners = new Set<() => void>();
    let stored: VerityHarnessProfile | undefined;
    let unsubscribeSource: (() => void) | undefined;
    let disposed = false;
    /** The decoded picture behind `photoCrop`, owned here until the crop closes. */
    let cropSource: VerityHarnessProfilePhotoCropSource | undefined;

    const cropClose = (): void => {
        cropSource?.close();
        cropSource = undefined;
    };

    const dirtyAgainst = (
        profile: VerityHarnessProfile | undefined,
        fields: { readonly email: string; readonly name: string },
    ): boolean => fields.name !== (profile?.name ?? "") || fields.email !== (profile?.email ?? "");

    const profileInput = (profile: VerityHarnessProfile | undefined): void => {
        if (disposed) return;
        stored = profile;
        const current = store.getState();
        // An edit in progress is the reader's, so an authoritative read replaces
        // the fields only while they still show what was stored.
        const adopt = !current.dirty && !current.saving;
        const fields = adopt
            ? { email: profile?.email ?? "", name: profile?.name ?? "" }
            : { email: current.email, name: current.name };
        const dirty = dirtyAgainst(profile, fields);
        const saved = profile !== undefined && profile.name !== "";
        const photo = photoEqual(current.photo, profile?.photo) ? current.photo : profile?.photo;
        if (
            fields.email === current.email &&
            fields.name === current.name &&
            dirty === current.dirty &&
            saved === current.saved &&
            current.loading === false &&
            current.error === undefined &&
            current.photo === photo
        )
            return;
        store.setState({
            ...current,
            ...fields,
            dirty,
            saved,
            loading: false,
            error: undefined,
            photo,
        });
    };

    /** Sends one photo change, reporting why it did not happen. */
    const photoSend = async (
        activity: "uploading" | "removing",
        send: () => Promise<void>,
        settled: Partial<VerityHarnessProfileSnapshot> = {},
    ): Promise<void> => {
        store.setState({ ...store.getState(), photoActivity: activity, photoError: undefined });
        try {
            // The source reports the profile that results through the
            // subscription, so there is nothing to adopt from the answer here.
            await send();
            if (disposed) return;
            store.setState({ ...store.getState(), ...settled, photoActivity: undefined });
        } catch (error) {
            if (disposed) return;
            store.setState({
                ...store.getState(),
                photoActivity: undefined,
                photoError: verityHarnessProfilePhotoError(
                    error,
                    activity === "uploading" ? "upload" : "removal",
                ).message,
            });
        }
    };

    const fieldUpdate = (fields: { readonly email?: string; readonly name?: string }): void => {
        const current = store.getState();
        if (current.saving) return;
        const next = {
            email: fields.email ?? current.email,
            name: fields.name ?? current.name,
        };
        if (
            next.email === current.email &&
            next.name === current.name &&
            current.saveError === undefined
        )
            return;
        store.setState({
            ...current,
            ...next,
            dirty: dirtyAgainst(stored, next),
            saveError: undefined,
        });
    };

    const start = (): void => {
        if (disposed || unsubscribeSource) return;
        unsubscribeSource = deps.source.subscribe(profileInput, (error) => {
            if (disposed) return;
            store.setState({
                ...store.getState(),
                loading: false,
                error: verityHarnessUserError(error),
            });
        });
    };

    const stop = (): void => {
        unsubscribeSource?.();
        unsubscribeSource = undefined;
    };

    return {
        get: () => store.getState(),
        subscribe(listener) {
            if (disposed) return () => undefined;
            listeners.add(listener);
            const unsubscribe = store.subscribe(listener);
            start();
            return () => {
                unsubscribe();
                listeners.delete(listener);
                if (listeners.size === 0) stop();
            };
        },
        displayNameUpdate(value) {
            fieldUpdate({ name: value });
        },
        emailUpdate(value) {
            fieldUpdate({ email: value });
        },
        profileRevert() {
            const current = store.getState();
            if (current.saving) return;
            store.setState({
                ...current,
                dirty: false,
                email: stored?.email ?? "",
                name: stored?.name ?? "",
                saveError: undefined,
            });
        },
        async profileSave() {
            const current = store.getState();
            if (current.saving) return;
            const email = current.email.trim();
            const name = current.name.trim();
            if (!name) {
                store.setState({ ...current, saveError: "Enter the name to author work as." });
                return;
            }
            if (!email || !email.includes("@")) {
                store.setState({
                    ...current,
                    saveError: "Enter the email used for Git commits.",
                });
                return;
            }
            store.setState({
                ...current,
                email,
                name,
                saving: true,
                saveError: undefined,
            });
            try {
                const profile = await deps.actions.profileSave({ email, name });
                if (disposed) return;
                store.setState({ ...store.getState(), saving: false });
                profileInput(profile);
            } catch (error) {
                if (disposed) return;
                store.setState({
                    ...store.getState(),
                    saving: false,
                    saveError: verityHarnessUserError(error).message,
                });
            }
        },
        async photoChoose(file) {
            const current = store.getState();
            if (current.photoActivity !== undefined || current.photoCrop !== undefined) return;
            if (!current.saved) {
                store.setState({
                    ...current,
                    photoError: "Save your name first, then add a photo.",
                });
                return;
            }
            store.setState({ ...current, photoActivity: "opening", photoError: undefined });
            let opened: VerityHarnessProfilePhotoCropSource;
            try {
                await verityHarnessProfilePhotoSourceCheck(file);
                opened = await deps.photoCodec.open(file);
            } catch (error) {
                if (disposed) return;
                store.setState({
                    ...store.getState(),
                    photoActivity: undefined,
                    photoError: verityHarnessProfilePhotoSourceError(error).message,
                });
                return;
            }
            if (disposed) {
                opened.close();
                return;
            }
            cropSource = opened;
            store.setState({
                ...store.getState(),
                photoActivity: undefined,
                photoCrop: {
                    imageUrl: opened.imageUrl,
                    width: opened.width,
                    height: opened.height,
                },
            });
        },
        photoCropConfirm(region) {
            const source = cropSource;
            if (source === undefined || store.getState().photoActivity !== undefined)
                return Promise.resolve();
            return photoSend(
                "uploading",
                async () => {
                    const encoded = await source.crop(region, VERITY_HARNESS_PROFILE_PHOTO_SIZE);
                    await deps.actions.photoUpload(await verityHarnessProfilePhotoRead(encoded));
                    // Stored: the crop has done its work, and its picture can go.
                    if (cropSource === source) cropClose();
                },
                { photoCrop: undefined },
            );
        },
        photoCropCancel() {
            const current = store.getState();
            if (current.photoCrop === undefined || current.photoActivity === "uploading") return;
            cropClose();
            store.setState({ ...current, photoCrop: undefined, photoError: undefined });
        },
        photoRemove() {
            const current = store.getState();
            if (current.photoActivity !== undefined || current.photoCrop !== undefined)
                return Promise.resolve();
            return photoSend("removing", () => deps.actions.photoRemove());
        },
        [Symbol.dispose]() {
            if (disposed) return;
            disposed = true;
            cropClose();
            stop();
            listeners.clear();
        },
    };
}

const NO_PROFILE: VerityHarnessProfileSnapshot = { ...EMPTY, loading: false };

export const verityHarnessProfileStoreNoop: VerityHarnessProfileStore = {
    get: () => NO_PROFILE,
    subscribe: () => () => undefined,
    displayNameUpdate: () => undefined,
    emailUpdate: () => undefined,
    profileRevert: () => undefined,
    profileSave: () => Promise.resolve(),
    photoChoose: () => Promise.resolve(),
    photoCropConfirm: () => Promise.resolve(),
    photoCropCancel: () => undefined,
    photoRemove: () => Promise.resolve(),
    [Symbol.dispose]: () => undefined,
};
