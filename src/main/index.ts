import { app, BrowserWindow, dialog, ipcMain, nativeImage, protocol } from "electron";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { createMainWindow } from "./window";
import { initDatabase, getDatabase, getDatabaseInfo } from "../db/connection";
import { dayRepository } from "../db/repositories/dayRepository";
import type { Day } from "../shared/types/day";
import { isMapDrawingLineColor, type MapDrawingLine } from "../shared/types/mapDrawingLine";
import type { DayIcon } from "../shared/types/dayIcon";
import type { MapIconPlacement } from "../shared/types/mapIconPlacement";
import type { MapIconTransition } from "../shared/types/mapIconTransition";
import { isMapLabelStyle, type MapLabel } from "../shared/types/mapLabel";
import { dayIconRepository } from "../db/repositories/dayIconRepository";
import { mapDrawingLineRepository } from "../db/repositories/mapDrawingLineRepository";
import { mapIconPlacementRepository } from "../db/repositories/mapIconPlacementRepository";
import { mapIconTransitionRepository } from "../db/repositories/mapIconTransitionRepository";
import { mapLabelRepository } from "../db/repositories/mapLabelRepository";
import { profileRepository } from "../db/repositories/profileRepository";
import { moveDayAndReconcileTransitions } from "../db/services/dayOrderService";
import {
  getManagedResourceStatus,
  getManagedResourceUrl,
  importManagedResource,
  migrateLegacyResources,
  resolveStoredResourcePath,
  storeManagedBuffer,
  toManagedRelativePath
} from "../db/services/managedAssetService";
import { exportProfilesBackup, importProfilesBackup } from "../db/services/profileBackupService";
import { prepareUpgradeBackup, recordApplicationVersion } from "../db/services/upgradeBackupService";
import type { MalvinasProfile } from "../shared/types/profile";
import type {
  CreateMapLabelPayload,
  CreateMapIconPlacementPayload,
  CreateMapDrawingLinePayload,
  CreateDayIconPayload,
  CreateDayPayload,
  DeleteMapDrawingLinePayload,
  DeleteMapIconTransitionPayload,
  DeleteMapIconPlacementPayload,
  DeleteMapLabelPayload,
  DeleteDayIconPayload,
  MoveDayPayload,
  UpsertMapIconTransitionPayload,
  SelectContentResourcePayload,
  UpdateMapIconPlacementContentPayload,
  UpdateMapIconPlacementPayload,
  UpdateMapLabelContentPayload,
  UpdateMapLabelPositionPayload,
  UpdateDayMapViewPayload,
  UpdateFeaturedDayTitlePayload,
  UpdateDayPayload
} from "../shared/types/ipc";

const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "gif", "bmp", "webp", "svg", "avif", "tif", "tiff", "ico"];
const VIDEO_EXTENSIONS = ["mp4", "webm", "mov", "m4v", "avi", "mkv", "wmv", "flv", "mpeg", "mpg", "ts", "mts", "m2ts", "3gp", "ogv"];

protocol.registerSchemesAsPrivileged([
  {
    scheme: "malvinas-media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

function getMimeType(filePath: string) {
  const extension = path.extname(filePath).toLowerCase();

  switch (extension) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".bmp":
      return "image/bmp";
    case ".gif":
      return "image/gif";
    case ".svg":
      return "image/svg+xml";
    case ".avif":
      return "image/avif";
    case ".tif":
    case ".tiff":
      return "image/tiff";
    case ".ico":
      return "image/x-icon";
    case ".mp4":
      return "video/mp4";
    case ".webm":
      return "video/webm";
    case ".mov":
      return "video/quicktime";
    case ".m4v":
      return "video/x-m4v";
    case ".avi":
      return "video/x-msvideo";
    case ".mkv":
      return "video/x-matroska";
    case ".wmv":
      return "video/x-ms-wmv";
    case ".flv":
      return "video/x-flv";
    case ".mpeg":
    case ".mpg":
      return "video/mpeg";
    case ".ts":
      return "video/mp2t";
    case ".mts":
    case ".m2ts":
      return "video/mp2t";
    case ".3gp":
      return "video/3gpp";
    case ".ogv":
      return "video/ogg";
    default:
      return "application/octet-stream";
  }
}

function getNormalizedExtension(filePath: string) {
  return path.extname(filePath).toLowerCase().replace(".", "");
}

function isAllowedContentResource(filePath: string, tipoContenido: "imagen" | "video") {
  const extension = getNormalizedExtension(filePath);
  const allowedExtensions = tipoContenido === "imagen" ? IMAGE_EXTENSIONS : VIDEO_EXTENSIONS;
  return allowedExtensions.includes(extension);
}

function getResourceDialogConfig(tipoContenido: "imagen" | "video") {
  if (tipoContenido === "imagen") {
    return {
      title: "Seleccionar imagen",
      filters: [
        {
          name: "Imagenes",
          extensions: IMAGE_EXTENSIONS
        }
      ]
    };
  }

  return {
    title: "Seleccionar video",
    filters: [
      {
        name: "Videos",
        extensions: VIDEO_EXTENSIONS
      }
    ]
  };
}

async function createTransparentIconCopy(sourcePath: string) {
  const image = nativeImage.createFromPath(sourcePath);

  if (image.isEmpty()) {
    throw new Error("No se pudo leer el icono PNG seleccionado.");
  }

  const { width, height } = image.getSize();
  const bitmap = Buffer.from(image.toBitmap());

  for (let offset = 0; offset < bitmap.length; offset += 4) {
    const blue = bitmap[offset];
    const green = bitmap[offset + 1];
    const red = bitmap[offset + 2];
    const alpha = bitmap[offset + 3];

    if (alpha === 0) {
      continue;
    }

    const alphaScale = 255 / alpha;
    const visibleRed = Math.min(255, red * alphaScale);
    const visibleGreen = Math.min(255, green * alphaScale);
    const visibleBlue = Math.min(255, blue * alphaScale);
    const lightestChannel = Math.min(visibleRed, visibleGreen, visibleBlue);
    const channelSpread = Math.max(visibleRed, visibleGreen, visibleBlue) - lightestChannel;

    if (lightestChannel < 220 || channelSpread > 24) {
      continue;
    }

    const remainingOpacity = Math.max(0, Math.min(1, (245 - lightestChannel) / 25));
    const nextAlpha = Math.round(alpha * remainingOpacity);
    const premultipliedScale = alpha === 0 ? 0 : nextAlpha / alpha;

    bitmap[offset] = Math.round(blue * premultipliedScale);
    bitmap[offset + 1] = Math.round(green * premultipliedScale);
    bitmap[offset + 2] = Math.round(red * premultipliedScale);
    bitmap[offset + 3] = nextAlpha;
  }

  const processedImage = nativeImage.createFromBitmap(bitmap, { width, height, scaleFactor: 1 });
  return storeManagedBuffer(processedImage.toPNG(), "icon", ".png");
}

function registerManagedMediaProtocol() {
  protocol.handle("malvinas-media", async (request) => {
    try {
      const requestUrl = new URL(request.url);

      if (requestUrl.hostname !== "asset") {
        return new Response("Recurso no valido", { status: 400 });
      }

      const relativePath = decodeURIComponent(requestUrl.pathname.replace(/^\/+/, ""));
      const absolutePath = resolveStoredResourcePath(relativePath);

      if (!absolutePath) {
        return new Response("Recurso no valido", { status: 400 });
      }

      try {
        toManagedRelativePath(absolutePath);
      } catch {
        return new Response("Acceso denegado", { status: 403 });
      }

      const stats = await fs.promises.stat(absolutePath).catch(() => null);

      if (!stats?.isFile()) {
        return new Response("Recurso no encontrado", { status: 404 });
      }

      const baseHeaders = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=31536000, immutable",
        "Content-Type": getMimeType(absolutePath)
      };
      const rangeHeader = request.headers.get("range");

      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader);

        if (!match) {
          return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${stats.size}` } });
        }

        const requestedStart = match[1] ? Number(match[1]) : null;
        const requestedEnd = match[2] ? Number(match[2]) : null;
        const isSuffixRange = requestedStart === null;
        const start = isSuffixRange
          ? Math.max(0, stats.size - (requestedEnd ?? 0))
          : requestedStart;
        const end = isSuffixRange
          ? stats.size - 1
          : Math.min(requestedEnd ?? stats.size - 1, stats.size - 1);

        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= stats.size) {
          return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${stats.size}` } });
        }

        const stream = Readable.toWeb(fs.createReadStream(absolutePath, { start, end })) as ReadableStream;
        return new Response(request.method === "HEAD" ? null : stream, {
          status: 206,
          headers: {
            ...baseHeaders,
            "Content-Length": String(end - start + 1),
            "Content-Range": `bytes ${start}-${end}/${stats.size}`
          }
        });
      }

      const stream = Readable.toWeb(fs.createReadStream(absolutePath)) as ReadableStream;
      return new Response(request.method === "HEAD" ? null : stream, {
        status: 200,
        headers: { ...baseHeaders, "Content-Length": String(stats.size) }
      });
    } catch {
      return new Response("No se pudo leer el recurso", { status: 500 });
    }
  });
}

function enrichDays(days: Day[]) {
  return days.map((day) => ({
    ...day,
    imagenFondoDataUrl: null,
    fondoMediaDataUrl: null,
    tipoFondoMedia: null
  }));
}

function enrichIconsByDay(icons: DayIcon[]) {
  return icons.reduce<Record<number, DayIcon[]>>((accumulator, icon) => {
    const item = {
      ...icon,
      iconoDataUrl: getManagedResourceUrl(icon.rutaIconoLocal)
    };

    if (!accumulator[icon.dayId]) {
      accumulator[icon.dayId] = [];
    }

    accumulator[icon.dayId].push(item);
    return accumulator;
  }, {});
}

function enrichMapPlacementsByDay(placements: MapIconPlacement[], icons: DayIcon[]) {
  const iconsById = new Map(icons.map((icon) => [icon.id, icon] as const));

  return placements.reduce<Record<number, MapIconPlacement[]>>((accumulator, placement) => {
    const libraryIcon = iconsById.get(placement.libraryIconId);
    const images = placement.imagenes.map((image) => ({
      ...image,
      imagenDataUrl: getManagedResourceUrl(image.rutaImagenLocal),
      imagenEstado: getManagedResourceStatus(image.rutaImagenLocal)
    }));
    const firstImage = images[0];
    const item = {
      ...placement,
      nombreIcono: libraryIcon?.nombre,
      iconoDataUrl: getManagedResourceUrl(libraryIcon?.rutaIconoLocal ?? null),
      imagenes: images,
      imagenDataUrl: firstImage?.imagenDataUrl ?? null,
      videoDataUrl: getManagedResourceUrl(placement.rutaVideoLocal ?? null),
      imagenEstado: firstImage?.imagenEstado ?? "empty",
      videoEstado: getManagedResourceStatus(placement.rutaVideoLocal)
    };

    if (!accumulator[placement.dayId]) {
      accumulator[placement.dayId] = [];
    }

    accumulator[placement.dayId].push(item);
    return accumulator;
  }, {});
}

function groupMapDrawingLinesByDay(lines: MapDrawingLine[]) {
  return lines.reduce<Record<number, MapDrawingLine[]>>((accumulator, line) => {
    if (!accumulator[line.dayId]) {
      accumulator[line.dayId] = [];
    }

    accumulator[line.dayId].push(line);
    return accumulator;
  }, {});
}

function groupMapLabelsByDay(labels: MapLabel[]) {
  return labels.reduce<Record<number, MapLabel[]>>((accumulator, label) => {
    if (!accumulator[label.dayId]) {
      accumulator[label.dayId] = [];
    }

    accumulator[label.dayId].push(label);
    return accumulator;
  }, {});
}

function getBootstrapData(profileId: string) {
  if (!profileId?.trim()) {
    throw new Error("No hay un perfil activo.");
  }

  dayRepository.assignUnowned(profileId);
  const info = getDatabaseInfo();
  const days = dayRepository.list(profileId);
  const dayIds = new Set(days.map((day) => day.id));
  const icons = dayIconRepository.listAll().filter((icon) => dayIds.has(icon.dayId));
  const drawingLines = mapDrawingLineRepository.listAll().filter((line) => dayIds.has(line.dayId));
  const placements = mapIconPlacementRepository.listAll().filter((placement) => dayIds.has(placement.dayId));
  const labels = mapLabelRepository.listAll().filter((label) => dayIds.has(label.dayId));
  const placementIds = new Set(placements.map((placement) => placement.id));
  const placementsById = new Map(placements.map((placement) => [placement.id, placement] as const));
  const transitions = mapIconTransitionRepository
    .listAll()
    .filter(
      (transition) => {
        if (!placementIds.has(transition.sourcePlacementId) || !placementIds.has(transition.targetPlacementId)) {
          return false;
        }

        const sourcePlacement = placementsById.get(transition.sourcePlacementId);
        const targetPlacement = placementsById.get(transition.targetPlacementId);

        return sourcePlacement?.trajectoryIdentifier === targetPlacement?.trajectoryIdentifier;
      }
    );

  return {
    appName: "Mapa de Eventos",
    databasePath: info.databasePath,
    dataDirectory: info.dataDirectory,
    days: enrichDays(days),
    iconsByDay: enrichIconsByDay(icons),
    mapDrawingLinesByDay: groupMapDrawingLinesByDay(drawingLines),
    mapPlacementsByDay: enrichMapPlacementsByDay(placements, icons),
    mapLabelsByDay: groupMapLabelsByDay(labels),
    mapIconTransitions: transitions
  };
}

function createRecoveredProfile(profileId: string, index: number): MalvinasProfile {
  const name = `Perfil recuperado ${index}`;

  return {
    id: profileId,
    name,
    avatar: null,
    avatarInitials: "PR",
    avatarColor: "#DBB060",
    createdAt: new Date().toISOString(),
    mapState: {
      startDay: 1,
      startCenter: [-59.5236, -51.7963],
      startZoom: 6.25
    },
    icons: [],
    drawings: {},
    mapPins: {},
    drawingStyle: {
      traceType: "trazo-libre",
      lineStyle: "lisa",
      color: "#DBB060"
    }
  };
}

function initializeProfiles(legacyProfiles: MalvinasProfile[]) {
  profileRepository.insertMissing(Array.isArray(legacyProfiles) ? legacyProfiles : []);

  const db = getDatabase();
  const missingProfileIds = db
    .prepare(
      `
        SELECT DISTINCT perfil_id
        FROM dias
        WHERE perfil_id IS NOT NULL
          AND perfil_id <> ''
          AND NOT EXISTS (SELECT 1 FROM perfiles WHERE perfiles.id = dias.perfil_id)
        ORDER BY perfil_id ASC
      `
    )
    .all() as Array<{ perfil_id: string }>;

  profileRepository.insertMissing(
    missingProfileIds.map((row, index) => createRecoveredProfile(row.perfil_id, index + 1))
  );
  return profileRepository.list();
}

function registerIpcHandlers() {
  ipcMain.handle("app:get-bootstrap-data", async (_event, profileId: string) => getBootstrapData(profileId));
  ipcMain.handle("profiles:initialize", async (_event, legacyProfiles: MalvinasProfile[]) =>
    initializeProfiles(legacyProfiles)
  );
  ipcMain.handle("profiles:save", async (_event, profile: MalvinasProfile) => {
    profileRepository.upsert(profile);
    return profileRepository.list();
  });
  ipcMain.handle("profiles:delete-data", async (_event, profileId: string) => {
    dayRepository.removeByProfile(profileId);
    profileRepository.remove(profileId);
  });
  ipcMain.handle("profiles:export", async () => {
    await migrateLegacyResources();
    const defaultName = `Perfiles-Malvinas-${new Date().toISOString().slice(0, 10)}.mape`;
    const result = await dialog.showSaveDialog({
      title: "Exportar perfiles",
      defaultPath: path.join(app.getPath("documents"), defaultName),
      filters: [{ name: "Copia de perfiles Mapa de Eventos", extensions: ["mape"] }]
    });

    if (result.canceled || !result.filePath) {
      return { canceled: true as const };
    }

    const exported = await exportProfilesBackup(result.filePath, app.getVersion());
    return { canceled: false as const, ...exported };
  });
  ipcMain.handle("profiles:import", async () => {
    const result = await dialog.showOpenDialog({
      title: "Importar perfiles",
      properties: ["openFile"],
      filters: [{ name: "Copia de perfiles Mapa de Eventos", extensions: ["mape"] }]
    });

    if (result.canceled || !result.filePaths[0]) {
      return { canceled: true as const };
    }

    if (path.extname(result.filePaths[0]).toLowerCase() !== ".mape") {
      throw new Error("El archivo seleccionado debe tener extension .mape.");
    }

    const imported = await importProfilesBackup(result.filePaths[0]);
    return { canceled: false as const, ...imported };
  });
  ipcMain.handle("days:create", async (_event, payload: CreateDayPayload, profileId: string) => {
    const etiquetaFecha = payload.etiquetaFecha.trim();

    if (!etiquetaFecha) {
      throw new Error("El nombre del dia no puede estar vacio.");
    }

    dayRepository.create(profileId, etiquetaFecha, Boolean(payload.esEventoDestacado));
    return getBootstrapData(profileId);
  });
  ipcMain.handle("days:delete", async (_event, dayId: number, profileId: string) => {
    dayRepository.remove(dayId);
    return getBootstrapData(profileId);
  });
  ipcMain.handle("days:update", async (_event, payload: UpdateDayPayload, profileId: string) => {
    const etiquetaFecha = payload.etiquetaFecha.trim();

    if (!etiquetaFecha) {
      throw new Error("El nombre del dia no puede estar vacio.");
    }

    dayRepository.update(payload.id, etiquetaFecha, Boolean(payload.esEventoDestacado));
    return getBootstrapData(profileId);
  });
  ipcMain.handle("days:update-featured-title", async (_event, payload: UpdateFeaturedDayTitlePayload, profileId: string) => {
    if (!payload || !Number.isInteger(payload.dayId) || typeof payload.title !== "string" || !profileId?.trim()) {
      throw new Error("Los datos del destacado no son validos.");
    }

    dayRepository.updateFeaturedTitle(profileId, payload.dayId, payload.title);
    return getBootstrapData(profileId);
  });
  ipcMain.handle("days:move", async (_event, payload: MoveDayPayload, profileId: string) => {
    if (payload.direction !== -1 && payload.direction !== 1) {
      throw new Error("La direccion seleccionada no es valida.");
    }

    moveDayAndReconcileTransitions(profileId, payload.dayId, payload.direction);
    return getBootstrapData(profileId);
  });
  ipcMain.handle("days:update-map-view", async (_event, payload: UpdateDayMapViewPayload, profileId: string) => {
    const values = [payload.longitude, payload.latitude, payload.zoom];
    const shouldReset = values.every((value) => value === null);

    if (!Number.isFinite(payload.speed) || payload.speed < 0 || payload.speed > 100) {
      throw new Error("La velocidad de la vista inicial no es valida.");
    }

    if (!shouldReset && values.some((value) => value === null || !Number.isFinite(value))) {
      throw new Error("La vista inicial del dia no es valida.");
    }

    if (
      !shouldReset &&
      (Number(payload.longitude) < -180 ||
        Number(payload.longitude) > 180 ||
        Number(payload.latitude) < -85.05112878 ||
        Number(payload.latitude) > 85.05112878 ||
        Number(payload.zoom) < 0 ||
        Number(payload.zoom) > 22)
    ) {
      throw new Error("La vista inicial del dia esta fuera de los limites del mapa.");
    }

    dayRepository.updateMapView(
      payload.dayId,
      payload.longitude,
      payload.latitude,
      payload.zoom,
      Math.round(payload.speed)
    );
    return getBootstrapData(profileId);
  });
  ipcMain.handle("icons:select-png", async () => {
    const result = await dialog.showOpenDialog({
      title: "Seleccionar icono PNG",
      properties: ["openFile"],
      filters: [
        {
          name: "PNG",
          extensions: ["png"]
        }
      ]
    });

    if (result.canceled) {
      return null;
    }

    const selectedPath = result.filePaths[0] ?? null;
    return selectedPath ? await createTransparentIconCopy(selectedPath) : null;
  });
  ipcMain.handle("icons:create", async (_event, payload: CreateDayIconPayload, profileId: string) => {
    if (!payload.dayId) {
      throw new Error("Primero selecciona un dia.");
    }

    if (!payload.nombre.trim()) {
      throw new Error("El icono necesita un nombre.");
    }

    dayIconRepository.create(payload.dayId, payload.nombre, payload.rutaIconoLocal);
    return getBootstrapData(profileId);
  });
  ipcMain.handle("icons:delete", async (_event, payload: DeleteDayIconPayload, profileId: string) => {
    dayIconRepository.remove(payload.iconId);
    return getBootstrapData(profileId);
  });
  ipcMain.handle("map-lines:create", async (_event, payload: CreateMapDrawingLinePayload, profileId: string) => {
    if (!payload.dayId) {
      throw new Error("Primero selecciona un dia.");
    }

    if (!Array.isArray(payload.pointsPct) || payload.pointsPct.length < 4) {
      throw new Error("La linea no tiene suficientes puntos.");
    }

    const color = isMapDrawingLineColor(payload.color) ? payload.color : "yellow";
    mapDrawingLineRepository.create(payload.dayId, payload.style, color, payload.pointsPct);
    return getBootstrapData(profileId);
  });
  ipcMain.handle("map-lines:delete", async (_event, payload: DeleteMapDrawingLinePayload, profileId: string) => {
    mapDrawingLineRepository.remove(payload.lineId);
    return getBootstrapData(profileId);
  });
  ipcMain.handle("map-transitions:upsert", async (_event, payload: UpsertMapIconTransitionPayload, profileId: string) => {
    if (!payload.sourcePlacementId || !payload.targetPlacementId) {
      throw new Error("La transicion necesita origen y destino.");
    }

    if (!Array.isArray(payload.pointsPct) || payload.pointsPct.length < 4) {
      throw new Error("La transicion no tiene suficientes puntos.");
    }

    if (!Array.isArray(payload.pointSpeeds)) {
      throw new Error("Las velocidades de la transicion no son validas.");
    }

    const placements = mapIconPlacementRepository.listAll();
    const sourcePlacement = placements.find((placement) => placement.id === payload.sourcePlacementId);
    const targetPlacement = placements.find((placement) => placement.id === payload.targetPlacementId);

    if (!sourcePlacement || !targetPlacement) {
      throw new Error("No se pudo encontrar el origen o destino de la transicion.");
    }

    if (sourcePlacement.trajectoryIdentifier !== targetPlacement.trajectoryIdentifier) {
      throw new Error("Los iconos deben tener el mismo identificador de trayectoria.");
    }

    const pointCount = Math.max(1, payload.pointsPct.length / 2 - 1);
    const pointSpeeds: number[] = [];

    for (let index = 0; index < pointCount; index += 1) {
      const speed = payload.pointSpeeds[index];
      pointSpeeds.push(
        Number.isFinite(speed)
          ? Math.min(100, Math.max(0, speed))
          : pointSpeeds[index - 1] ?? 50
      );
    }

    mapIconTransitionRepository.upsert(
      payload.sourcePlacementId,
      payload.targetPlacementId,
      payload.pointsPct,
      pointSpeeds
    );
    return getBootstrapData(profileId);
  });
  ipcMain.handle("map-transitions:delete", async (_event, payload: DeleteMapIconTransitionPayload, profileId: string) => {
    mapIconTransitionRepository.remove(payload.transitionId);
    return getBootstrapData(profileId);
  });
  ipcMain.handle("map-icons:create", async (_event, payload: CreateMapIconPlacementPayload, profileId: string) => {
    mapIconPlacementRepository.create(payload.dayId, payload.libraryIconId, payload.posXPct, payload.posYPct);
    return getBootstrapData(profileId);
  });
  ipcMain.handle("map-icons:update", async (_event, payload: UpdateMapIconPlacementPayload, profileId: string) => {
    mapIconPlacementRepository.updatePosition(payload.placementId, payload.posXPct, payload.posYPct);
    return getBootstrapData(profileId);
  });
  ipcMain.handle("map-icons:delete", async (_event, payload: DeleteMapIconPlacementPayload, profileId: string) => {
    mapIconPlacementRepository.remove(payload.placementId);
    return getBootstrapData(profileId);
  });
  ipcMain.handle("map-labels:create", async (_event, payload: CreateMapLabelPayload, profileId: string) => {
    if (!payload.dayId || !Number.isFinite(payload.posXPct) || !Number.isFinite(payload.posYPct)) {
      throw new Error("No se pudo determinar la posicion de la etiqueta.");
    }

    mapLabelRepository.create(
      payload.dayId,
      Math.min(100, Math.max(0, payload.posXPct)),
      Math.min(100, Math.max(0, payload.posYPct)),
      isMapLabelStyle(payload.style) ? payload.style : "gray"
    );
    return getBootstrapData(profileId);
  });
  ipcMain.handle("map-labels:update-position", async (_event, payload: UpdateMapLabelPositionPayload, profileId: string) => {
    if (!Number.isFinite(payload.posXPct) || !Number.isFinite(payload.posYPct)) {
      throw new Error("No se pudo determinar la posicion de la etiqueta.");
    }

    mapLabelRepository.updatePosition(
      payload.labelId,
      Math.min(100, Math.max(0, payload.posXPct)),
      Math.min(100, Math.max(0, payload.posYPct))
    );
    return getBootstrapData(profileId);
  });
  ipcMain.handle("map-labels:update-content", async (_event, payload: UpdateMapLabelContentPayload, profileId: string) => {
    const text = payload.text.trim();

    if (!text) {
      throw new Error("La etiqueta necesita un texto.");
    }

    mapLabelRepository.updateContent(payload.labelId, text.slice(0, 120));
    return getBootstrapData(profileId);
  });
  ipcMain.handle("map-labels:delete", async (_event, payload: DeleteMapLabelPayload, profileId: string) => {
    mapLabelRepository.remove(payload.labelId);
    return getBootstrapData(profileId);
  });
  ipcMain.handle("map-icons:update-content", async (_event, payload: UpdateMapIconPlacementContentPayload, profileId: string) => {
    if (
      !Array.isArray(payload.rutasImagenesLocales) ||
      payload.rutasImagenesLocales.some(
        (imagePath) => typeof imagePath !== "string" || !isAllowedContentResource(imagePath, "imagen")
      )
    ) {
      throw new Error("El archivo seleccionado no es una imagen valida.");
    }

    if (payload.rutaVideoLocal && !isAllowedContentResource(payload.rutaVideoLocal, "video")) {
      throw new Error("El archivo seleccionado no es un video valido.");
    }

    if (!Number.isInteger(payload.trajectoryIdentifier) || payload.trajectoryIdentifier <= 0) {
      throw new Error("El identificador de trayectoria debe ser un numero entero mayor a cero.");
    }

    const placements = mapIconPlacementRepository.listAll();
    const currentPlacement = placements.find((placement) => placement.id === payload.placementId);

    if (!currentPlacement) {
      throw new Error("No se encontro el icono que quieres editar.");
    }

    const duplicateInDay = placements.some(
      (placement) =>
        placement.id !== payload.placementId &&
        placement.dayId === currentPlacement.dayId &&
        placement.trajectoryIdentifier === payload.trajectoryIdentifier
    );

    if (duplicateInDay) {
      throw new Error("Ese identificador de trayectoria ya esta siendo usado por otro icono de este dia.");
    }

    const persistResource = async (
      selectedPath: string | null,
      currentPath: string | null | undefined,
      kind: "image" | "video"
    ) => {
      if (!selectedPath) {
        return null;
      }

      if (selectedPath === currentPath && getManagedResourceStatus(selectedPath) !== "available") {
        return selectedPath;
      }

      return importManagedResource(selectedPath, kind);
    };
    const currentImagePaths = new Set(currentPlacement.imagenes.map((image) => image.rutaImagenLocal));
    const uniqueImagePaths = payload.rutasImagenesLocales.filter(
      (imagePath, index, paths) => paths.indexOf(imagePath) === index
    );
    const managedImagePaths: string[] = [];

    for (const imagePath of uniqueImagePaths) {
      let managedImagePath: string;

      if (currentImagePaths.has(imagePath) && getManagedResourceStatus(imagePath) !== "available") {
        managedImagePath = imagePath;
      } else {
        managedImagePath = await importManagedResource(imagePath, "image");
      }

      if (!managedImagePaths.includes(managedImagePath)) {
        managedImagePaths.push(managedImagePath);
      }
    }
    const managedVideoPath = await persistResource(
      payload.rutaVideoLocal,
      currentPlacement.rutaVideoLocal,
      "video"
    );

    mapIconPlacementRepository.updateContent(
      payload.placementId,
      payload.trajectoryIdentifier,
      payload.tituloContenido,
      payload.textoDescriptivo,
      managedImagePaths,
      managedVideoPath
    );
    return getBootstrapData(profileId);
  });
  ipcMain.handle("content:select-resource", async (_event, payload: SelectContentResourcePayload) => {
    const dialogConfig = getResourceDialogConfig(payload.tipoContenido);
    const result = await dialog.showOpenDialog({
      title: dialogConfig.title,
      properties: payload.tipoContenido === "imagen" ? ["openFile", "multiSelections"] : ["openFile"],
      filters: dialogConfig.filters
    });

    if (result.canceled) {
      return [];
    }

    const selectedPaths = payload.tipoContenido === "imagen" ? result.filePaths : result.filePaths.slice(0, 1);

    if (!selectedPaths.length) {
      return [];
    }

    if (selectedPaths.some((selectedPath) => !isAllowedContentResource(selectedPath, payload.tipoContenido))) {
      throw new Error(`El archivo seleccionado no es valido para ${payload.tipoContenido}.`);
    }

    return selectedPaths;
  });
}

async function bootstrap() {
  await app.whenReady();
  await prepareUpgradeBackup(app.getVersion());
  initDatabase();
  registerManagedMediaProtocol();
  const migrationResult = await migrateLegacyResources();

  if (migrationResult.unavailablePaths.length) {
    console.warn(
      `No se pudieron migrar ${migrationResult.unavailablePaths.length} recursos porque no estan disponibles.`
    );
  }

  registerIpcHandlers();
  await recordApplicationVersion(app.getVersion());
  createMainWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

// Mantener los ajustes y las claves locales en el mismo perfil de usuario de Windows entre versiones.
app.setPath("userData", path.join(app.getPath("appData"), "mapa-malvinas"));
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  bootstrap().catch((error) => {
    console.error("Error al iniciar la aplicacion:", error);
    dialog.showErrorBox("No se pudo iniciar Mapa de Eventos", error instanceof Error ? error.message : String(error));
    app.quit();
  });
}
