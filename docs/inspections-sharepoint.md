# Inspections de remise et de retour : brancher SharePoint

Les inspections se font au téléphone (menu **Inspections** de la console). Les photos partent directement du
téléphone vers SharePoint ; le site ne garde que les données (grille, relevés, signature en attendant le classement).
Tant que SharePoint n'est pas branché, le menu Inspections n'apparaît pas et la console fonctionne comme avant
(bouton « Marquer comme remise (en cours) », photos de retour dans la fiche de la réservation).

## Où vont les fichiers

Site SharePoint **IceBox**, une bibliothèque (d'abord `TEST_Remorques`, ensuite `Remorques`) :

```
Remorque 3/
  2026-12-16 Traiteur Exemple inc. (HEV4LU)/      un dossier par location
    Contrat signé.pdf                             copie du contrat (ou « Contrat (non signé).pdf »)
    Remise/
      Remise 01 Avant.jpg … Remise 08 Pneus.jpg   les 8 vues imposées, avec bandeau date et heure
      Remise Problème 1 - Carrosserie.jpg         photos de près des problèmes
      Remise Preuve d'assurance.jpg
      Remise Signature du client.png
      Rapport de remise.pdf                       l'annexe A du contrat, signée
    Retour/
      Retour 01 Avant.jpg …
      Rapport de retour.pdf                       comparaison remise | retour, nouveaux dommages
```

## Mise en place (à faire par Frédéric, administrateur)

Aucun secret : l'annuaire ERACO interdit les secrets client (« Client secrets are blocked by a tenant-wide policy »).
Le site se présente à Entra avec son propre jeton Vercel, qu'Entra reconnaît grâce à un identifiant fédéré (étape 3).

**Où on en est (16 décembre 2026)** : étapes 1 à 7 faites — inscription créée dans l'annuaire ERACO,
`Sites.Selected` consentie, identifiant fédéré Vercel ajouté, écriture accordée sur le seul site IceBox et vérifiée,
bibliothèque `TEST_Remorques` créée (vérifiée : nom et adresse `TEST_Remorques`, vide), variables entrées dans Vercel
(Production), migration appliquée à la base de production ; le code est passé dans `master` le même soir pour être
déployé. Restent l'essai réel au téléphone, puis la bibliothèque `Remorques`, et le retrait de `Sites.FullControl.All`
dans Graph Explorer à la fin du prototype (voir « À la fin du prototype »).

1. **Inscription d'application** — Entra (portail Azure) › Inscriptions d'applications › Nouvelle inscription :
   nom `ICEBOX Réservations – SharePoint`, comptes de cet annuaire seulement, sans URI de redirection.
   Notez l'**ID d'application (client)** et l'**ID de l'annuaire (locataire)**.
2. **Permission** — API autorisées › Ajouter › Microsoft Graph › Autorisations d'application ›
   `Sites.Selected`, puis **Accorder le consentement administrateur**. Cette permission ne donne accès à aucun site
   tant qu'on ne l'accorde pas site par site (étape 4).
3. **Identifiant fédéré (pas de secret)** — Certificats et secrets › Identifiants fédérés › Ajouter : scénario
   « Autre émetteur » (Other issuer), sujet explicite, avec les valeurs que Vercel affiche dans le projet › Settings ›
   Security › « Secure Backend Access with OIDC Federation » (mode Team, déjà actif) :

   | Champ | Valeur |
   | --- | --- |
   | Émetteur (Issuer) | `https://oidc.vercel.com/icebox-trailers` |
   | Sujet (Value) | `owner:icebox-trailers:project:icebox-booking-master:environment:production` |
   | Nom | `vercel-icebox-booking-master-production` |
   | Audience | `https://vercel.com/icebox-trailers` (remplace `api://AzureADTokenExchange`) |

   Seuls les déploiements de production de ce projet Vercel sont reconnus. Si l'équipe ou le projet Vercel change de
   nom, ces valeurs changent : corrigez l'identifiant fédéré (sinon : « Entra refuse le jeton de ce site Vercel »).
4. **Accès au seul site IceBox, en écriture** — dans Graph Explorer, connecté avec votre compte administrateur :
   onglet « Modify permissions » › `Sites.FullControl.All` › Consent. Dans la fenêtre Microsoft, laissez **décochée**
   la case « Consent on behalf of your organization » ; cochée, elle donne cette permission dans Graph Explorer à tous
   les employés. Puis, avec la méthode POST :

   ```
   POST https://graph.microsoft.com/v1.0/sites/eracoconstructioninc.sharepoint.com,176d2a71-caed-440c-b050-b87222461549,ba934d86-ba24-496e-8ab0-8341b16294ac/permissions
   {
     "roles": ["write"],
     "grantedToIdentities": [
       { "application": { "id": "<ID d'application de l'étape 1>", "displayName": "ICEBOX Réservations – SharePoint" } }
     ]
   }
   ```

   Réponse attendue : `201 Created`. Vérification : un `GET` sur la même adresse liste une seule entrée,
   `"roles": ["write"]` pour `ICEBOX Réservations – SharePoint`. Ensuite, dans Entra › Applications d'entreprise ›
   Graph Explorer › Autorisations, `Sites.FullControl.All` ne doit pas figurer sous « Consentement administrateur » ;
   si elle y figure, « … › Révoquer l'autorisation » (l'accès donné à l'application sur le site reste en place).

5. **Bibliothèque d'essai** — dans le site IceBox, créez la bibliothèque de documents `TEST_Remorques`. Le site la
   cherche par ce nom (majuscules ou non) ; laissez-la vide, il crée lui-même les dossiers des remorques.
6. **Vercel** — projet icebox-booking-master › Settings › Environment Variables, type « Config », Production
   seulement. Le code en ligne avant cette branche ne les lit pas ; elles servent au déploiement de la branche,
   après l'étape 7 :

   | Variable | Valeur |
   | --- | --- |
   | `SHAREPOINT_TENANT_ID` | ID de l'annuaire (étape 1) |
   | `SHAREPOINT_CLIENT_ID` | ID d'application (étape 1) |
   | `SHAREPOINT_LIBRARY` | `TEST_Remorques` pour l'essai, `Remorques` ensuite |

   Pas de `SHAREPOINT_CLIENT_SECRET` : sans lui, le site utilise le jeton Vercel. (Là où les secrets sont permis, un
   secret dans cette variable, avec `SHAREPOINT_SECRET_EXPIRES` au format `AAAA-MM-JJ`, passerait avant le jeton.)

7. **Base de données** — la migration `20261216164901_trailer_inspections` (deux tables ajoutées, rien de modifié)
   doit être appliquée à la base de production avant le déploiement. Seulement avec votre accord.

## Passer de l'essai à la production

Créez la bibliothèque `Remorques`, changez `SHAREPOINT_LIBRARY` dans Vercel et redéployez. Les inspections déjà
faites restent dans `TEST_Remorques` (chaque location garde la bibliothèque où sa remise a été classée).

## À la fin du prototype

Retirez `Sites.FullControl.All` de Graph Explorer. Le 16 décembre 2026, elle a été consentie pour toute
l'organisation, alors qu'elle ne sert qu'à modifier l'accès de l'application au site : Entra › Applications
d'entreprise › Graph Explorer › Autorisations › Consentement administrateur › `Sites.FullControl.All` › … ›
Révoquer l'autorisation. L'accès de l'application au site IceBox reste en place.

## Rien à renouveler

L'identifiant fédéré n'expire pas, et le jeton Vercel est refait à chaque requête : aucun secret à changer tous les
deux ans. Seule précaution : garder les noms de l'équipe (`icebox-trailers`) et du projet (`icebox-booking-master`)
dans Vercel, ou corriger l'identifiant fédéré s'ils changent (étape 3).

## Si le classement échoue

L'inspection est quand même terminée (la location démarre, le dommage est signalé). La page de l'inspection affiche
« Pas encore classée dans SharePoint » avec la raison et un bouton **Réessayer le classement** ; l'échec est aussi
inscrit au journal (Problèmes).

## Essayer en local

`SHAREPOINT_PROVIDER=local` simule SharePoint dans `uploads/sharepoint-simule/` (jamais sur Vercel). Voir
`tests/db/README.md` pour lancer le site sur une base de test, jamais sur la base de production.
