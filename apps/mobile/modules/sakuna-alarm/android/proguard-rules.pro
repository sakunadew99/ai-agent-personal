# Applied to the app's release build (consumerProguardFiles in build.gradle).
#
# Room creates each database by reflection: Class.forName("<Name>_Impl").newInstance(). Room's own rule
# (-keep class * extends androidx.room.RoomDatabase) keeps the class but not its no-arg constructor, and
# R8 full mode then removes it, so the app crashed at launch with
# "Failed to create an instance of androidx.work.impl.WorkDatabase" (from WorkManagerInitializer).
# WorkManager and its Room database come in through ML Kit pose detection (com.google.mlkit:acceleration).
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.WorkDatabase_Impl { <init>(); }

# Same pattern in firebase-components 16.1.0, which ML Kit uses at app start (MlKitInitProvider):
# registrars are listed in the manifest and created by reflection, but its rule keeps only the class.
-keep class * implements com.google.firebase.components.ComponentRegistrar { <init>(); }
