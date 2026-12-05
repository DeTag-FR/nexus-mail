import { defineMessages } from '@shared/i18n'

export { defineMessages, getLang, intlLocale, LANGS, type Lang } from '@shared/i18n'

/**
 * Textes communs à toute l'interface (boutons génériques du kit UI, palette, mises à jour).
 * Un module ne modifie pas ce dictionnaire : ses textes vont dans son propre `i18n.ts`.
 */
export const common = defineMessages({
  fr: {
    close: 'Fermer',
    cancel: 'Annuler',
    confirm: 'Confirmer',
    validate: 'Valider',
    save: 'Enregistrer',
    delete: 'Supprimer',
    edit: 'Modifier',
    retry: 'Réessayer',
    loading: 'Chargement…',
    resizeHint: 'Glisser pour redimensionner (double-clic : largeur par défaut)',
    paletteSearch: 'Rechercher une commande…',
    paletteEmpty: 'Aucune commande',
    goTo: (label: string) => `Aller à ${label}`,
    updateReady: (v: string) => `Nexus ${v} est prête à être installée.`,
    updateAvailable: (v: string) => `Nexus ${v} est disponible.`,
    restartInstall: 'Redémarrer et installer',
    download: 'Télécharger',
    customColor: 'Couleur personnalisée',
    colors: ['Bleu', 'Rouge', 'Vert', 'Orange', 'Violet', 'Turquoise', 'Rose', 'Ardoise', 'Orange vif', 'Ambre', 'Jaune', 'Vert clair', 'Cyan', 'Bleu vif', 'Indigo', 'Prune', 'Marron', 'Gris']
  },
  de: {
    close: 'Schliessen',
    cancel: 'Abbrechen',
    confirm: 'Bestätigen',
    validate: 'OK',
    save: 'Speichern',
    delete: 'Löschen',
    edit: 'Bearbeiten',
    retry: 'Erneut versuchen',
    loading: 'Wird geladen…',
    resizeHint: 'Ziehen, um die Grösse zu ändern (Doppelklick: Standardbreite)',
    paletteSearch: 'Befehl suchen…',
    paletteEmpty: 'Keine Befehle',
    goTo: (label: string) => `Gehe zu ${label}`,
    updateReady: (v: string) => `Nexus ${v} ist bereit zur Installation.`,
    updateAvailable: (v: string) => `Nexus ${v} ist verfügbar.`,
    restartInstall: 'Neu starten und installieren',
    download: 'Herunterladen',
    customColor: 'Eigene Farbe',
    colors: ['Blau', 'Rot', 'Grün', 'Orange', 'Violett', 'Türkis', 'Rosa', 'Schiefergrau', 'Leuchtorange', 'Bernstein', 'Gelb', 'Hellgrün', 'Cyan', 'Leuchtblau', 'Indigo', 'Pflaume', 'Braun', 'Grau']
  },
  it: {
    close: 'Chiudi',
    cancel: 'Annulla',
    confirm: 'Conferma',
    validate: 'OK',
    save: 'Salva',
    delete: 'Elimina',
    edit: 'Modifica',
    retry: 'Riprova',
    loading: 'Caricamento…',
    resizeHint: 'Trascina per ridimensionare (doppio clic: larghezza predefinita)',
    paletteSearch: 'Cerca un comando…',
    paletteEmpty: 'Nessun comando',
    goTo: (label: string) => `Vai a ${label}`,
    updateReady: (v: string) => `Nexus ${v} è pronta per l’installazione.`,
    updateAvailable: (v: string) => `Nexus ${v} è disponibile.`,
    restartInstall: 'Riavvia e installa',
    download: 'Scarica',
    customColor: 'Colore personalizzato',
    colors: ['Blu', 'Rosso', 'Verde', 'Arancione', 'Viola', 'Turchese', 'Rosa', 'Ardesia', 'Arancione vivo', 'Ambra', 'Giallo', 'Verde chiaro', 'Ciano', 'Blu vivo', 'Indaco', 'Prugna', 'Marrone', 'Grigio']
  },
  en: {
    close: 'Close',
    cancel: 'Cancel',
    confirm: 'Confirm',
    validate: 'OK',
    save: 'Save',
    delete: 'Delete',
    edit: 'Edit',
    retry: 'Try again',
    loading: 'Loading…',
    resizeHint: 'Drag to resize (double-click: default width)',
    paletteSearch: 'Search for a command…',
    paletteEmpty: 'No commands',
    goTo: (label: string) => `Go to ${label}`,
    updateReady: (v: string) => `Nexus ${v} is ready to install.`,
    updateAvailable: (v: string) => `Nexus ${v} is available.`,
    restartInstall: 'Restart and install',
    download: 'Download',
    customColor: 'Custom colour',
    colors: ['Blue', 'Red', 'Green', 'Orange', 'Purple', 'Turquoise', 'Pink', 'Slate', 'Bright orange', 'Amber', 'Yellow', 'Light green', 'Cyan', 'Bright blue', 'Indigo', 'Plum', 'Brown', 'Grey']
  }
})
